import { app, ipcMain, net } from "electron";
import { spawn } from "child_process";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { randomUUID } from "crypto";
import { parsePlaylist, type LocalPlaylist } from "./localMusicMain";
import { downloaderCommand } from "./downloaderSetupMain";
// eslint-disable-next-line import/no-unresolved
import driverSource from "./musicDownloadDriver.py?raw";

interface DownloadTrack { name: string; artists: string; durationMs: number; uri: string }
interface Source { kind: "playlist" | "album" | "liked"; id: string; name: string }
interface Job { source?: Source; id: string; name: string; state: "running" | "complete" | "partial" | "failed"; message: string; playlist?: LocalPlaylist }
let job: Job | null = null;
let activeChild: { kill: () => unknown } | null = null;
let resuming = false;
let quitting = false;
const IDLE_LIMIT_MS = 10 * 60 * 1000;
/** Songs handed to the driver at a time. Each part is joined into the playlist as soon as it finishes. */
const PART_SIZE = 50;
const MAX_EMPTY_PARTS = 3;
/** How often a download that lost the network checks whether it is back. */
const NETWORK_CHECK_MS = 15_000;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const root = () => join(app.getPath("userData"), "offline-music");
/** "low" downloads YouTube's 48 kbps audio instead of its 130 kbps audio: about 1.3 MB a song instead of 3.5 MB. */
export type DownloadQuality = "normal" | "low";
const qualityFile = () => join(app.getPath("userData"), "downloader", "quality.json");
async function readQuality(): Promise<DownloadQuality> {
 try { return JSON.parse(await readFile(qualityFile(), "utf8")).quality === "low" ? "low" : "normal"; } catch { return "normal"; }
}
/** Brava's driver for CSVMusic is written beside the downloader's Python each time a part starts, so it matches this build. */
async function writeDriver(): Promise<string> {
 const file = join(app.getPath("userData"), "downloader", "brava_download.py");
 await mkdir(dirname(file), { recursive: true });
 await writeFile(file, driverSource, "utf8");
 return file;
}
// A finished download is saved beside its files, so it can still be imported if the app restarted before the library saved it.
async function findUnimported(): Promise<Job | null> {
 try {
  for (const id of await readdir(root())) {
   if (!ID_PATTERN.test(id)) continue;
   const dir = join(root(), id);
   try { await stat(join(dir, "imported")); continue; } catch { /* Not imported yet. */ }
   try { const found = JSON.parse(await readFile(join(dir, "result.json"), "utf8")) as Job; if (found.id === id && found.playlist) return found; } catch { /* Interrupted download. */ }
  }
 } catch { /* No downloads yet. */ }
 return null;
}
/**
 * A download the app was closed during (the car was switched off) has its request saved as job.json and no result.json.
 * One that was cancelled or failed for good has a "stopped" file, so it is not started again.
 */
async function findInterrupted(): Promise<{ id: string; name: string; source?: Source; tracks: DownloadTrack[] } | null> {
 for (const id of await downloadIds()) {
  const dir = join(root(), id);
  if (await exists(join(dir, "result.json")) || await exists(join(dir, "stopped"))) continue;
  try { const saved = JSON.parse(await readFile(join(dir, "job.json"), "utf8")); if (saved.id === id && Array.isArray(saved.tracks) && saved.tracks.length) return saved; } catch { /* Not a resumable download. */ }
 }
 return null;
}
/**
 * Writes a file so it survives the car being switched off straight after: the data is flushed to disk before the file
 * takes its name. A plain write can leave an empty file behind when the power goes (seen on the car, 2026-12-08).
 */
async function writeDurable(path: string, data: string) {
 const temporary = `${path}.tmp`;
 const file = await open(temporary, "w");
 try { await file.writeFile(data, "utf8"); await file.sync(); } finally { await file.close(); }
 await rename(temporary, path);
 // The folder's new entry is flushed too where the system allows it (not on Windows).
 try { const folder = await open(dirname(path), "r"); try { await folder.sync(); } finally { await folder.close(); } } catch { /* Best effort. */ }
}
const exists = (path: string) => stat(path).then(() => true, () => false);
const isOnline = () => { try { return net?.isOnline?.() ?? true; } catch { return true; } };
const wait = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms).unref?.(); });
const csvValue = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
function parseSource(value: unknown): Source | undefined {
 const s = value as Source | undefined;
 return s && ["playlist", "album", "liked"].includes(s.kind) && typeof s.id === "string" && typeof s.name === "string" ? { kind: s.kind, id: s.id, name: s.name } : undefined;
}
async function folderSize(dir: string): Promise<number> {
 let total = 0;
 for (const entry of await readdir(dir, { withFileTypes: true })) {
  const path = join(dir, entry.name);
  total += entry.isDirectory() ? await folderSize(path) : (await stat(path)).size;
 }
 return total;
}
const downloadIds = async () => (await readdir(root()).catch((): string[] => [])).filter(id => ID_PATTERN.test(id));
export function playlistCsv(tracks: DownloadTrack[]): string {
 return ["Track name,Artist name,Playlist name,Duration (ms),Track uri", ...tracks.map(t => [t.name, t.artists, "Playlist", t.durationMs, t.uri].map(csvValue).join(","))].join("\r\n") + "\r\n";
}
export function registerMusicDownloadIpc() {
 ipcMain.handle("music-download:status", async () => {
  if (!job) job = await findUnimported();
  // Carry on with a download the car was switched off during, once there is a network to download with.
  if (!job && !resuming && isOnline()) {
   resuming = true;
   try {
    const saved = await findInterrupted();
    if (saved && !job) {
     const active: Job = { source: parseSource(saved.source), id: saved.id, name: saved.name, state: "running", message: "Continuing the download…" };
     job = active;
     void downloadInParts(active, join(root(), saved.id), saved.tracks);
    }
   } finally { resuming = false; }
  }
  return job;
 });
 // A download in progress is picked up again on the next start rather than left running unseen.
 app.on?.("before-quit", () => { quitting = true; activeChild?.kill(); });
 ipcMain.handle("music-download:ack", async (_event, id: unknown) => { if (typeof id === "string" && ID_PATTERN.test(id)) await writeDurable(join(root(), id, "imported"), "").catch((): void => {}); });
 ipcMain.handle("music-download:dismiss", async (_event, id: unknown) => {
  if (typeof id !== "string" || !ID_PATTERN.test(id) || job?.id !== id || job.state === "running") return;
  if (job.playlist) await writeDurable(join(root(), id, "imported"), "").catch((): void => {});
  job = null;
 });
 ipcMain.handle("music-download:cancel", () => {
  if (job?.state !== "running") return;
  job.state = "failed"; job.message = "Download cancelled.";
  activeChild?.kill();
  void markStopped(job.id);
 });
 ipcMain.handle("music-download:quality", () => readQuality());
 ipcMain.handle("music-download:set-quality", async (_event, quality: unknown) => {
  if (quality !== "normal" && quality !== "low") return;
  await mkdir(dirname(qualityFile()), { recursive: true });
  await writeFile(qualityFile(), JSON.stringify({ quality }), "utf8");
 });
 ipcMain.handle("music-download:library", () => downloadsOnDisk());
 ipcMain.handle("music-download:storage", async () => {
  const sizes: Record<string, number> = {};
  for (const id of await downloadIds()) sizes[id] = await folderSize(join(root(), id)).catch(() => 0);
  return sizes;
 });
 ipcMain.handle("music-download:clear", async () => {
  if (job?.state !== "running") job = null;
  for (const id of await downloadIds()) if (job?.id !== id) await rm(join(root(), id), { recursive: true, force: true });
 });
 ipcMain.handle("music-download:delete", async (_event, id: unknown) => {
  if (typeof id !== "string" || !ID_PATTERN.test(id) || (job?.id === id && job.state === "running")) return false;
  if (job?.id === id) job = null;
  try { await rm(join(root(), id), { recursive: true, force: true }); return true; } catch { return false; }
 });
 ipcMain.handle("music-download:start", async (_event, name: unknown, tracks: unknown, source: unknown) => {
  if (job?.state === "running") throw new Error("A playlist is already downloading.");
  if (typeof name !== "string" || !name.trim() || !Array.isArray(tracks) || !tracks.length || tracks.length > 10000 || !tracks.every(t => t && typeof t.name === "string" && typeof t.artists === "string" && typeof t.uri === "string" && Number.isFinite(t.durationMs))) throw new Error("Invalid playlist.");
  const id = randomUUID();
  const active: Job = { source: parseSource(source), id, name: name.trim(), state: "running", message: "Starting CSVMusic…" };
  job = active;
  const dir = join(root(), id);
  try { await mkdir(dir, { recursive: true }); await writeDurable(join(dir, "job.json"), JSON.stringify({ id, name: active.name, source: active.source, tracks: (tracks as DownloadTrack[]).map(({ name, artists, durationMs, uri }) => ({ name, artists, durationMs, uri })) })); }
  catch { active.state = "failed"; active.message = "Could not create the download folder."; throw new Error(active.message); }
  void downloadInParts(active, dir, tracks as DownloadTrack[]);
  return active;
 });
}

/** Splits a playlist into parts of at most `size` songs, in order. */
export function splitParts<T>(items: T[], size = PART_SIZE): T[][] {
 const parts: T[][] = [];
 for (let i = 0; i < items.length; i += size) parts.push(items.slice(i, i + size));
 return parts;
}

interface PartResult { code: number | null; started: boolean; output: string }
/** Runs the driver on one part. Its progress is shown with the part number when there is more than one. */
function runPart(active: Job, driver: string, csv: string, out: string, label: string, quality: DownloadQuality, have: string): Promise<PartResult> {
 return new Promise(resolve => {
  const { python, env } = downloaderCommand();
  const child = spawn(python, ["-u", driver, "--csv", csv, "--out", out, "--quality", quality, "--have", have], { windowsHide: true, env });
  let output = "";
  let started = true;
  activeChild = child;
  let idle: NodeJS.Timeout | undefined;
  const watch = () => { clearTimeout(idle); idle = setTimeout(() => { if (active.state === "running") { active.state = "failed"; active.message = "Download stopped: CSVMusic stopped responding."; child.kill(); } }, IDLE_LIMIT_MS); idle.unref?.(); };
  watch();
  const collect = (chunk: Buffer) => { watch(); output = (output + chunk.toString("utf8")).slice(-8000); const lines = output.trim().split(/\r?\n/); const last = lines[lines.length - 1]?.slice(0, 250); if (last && active.state === "running") active.message = label + last; };
  child.stdout.on("data", collect); child.stderr.on("data", collect);
  let done = false;
  const finish = (code: number | null) => { if (done) return; done = true; clearTimeout(idle); if (activeChild === child) activeChild = null; resolve({ code, started, output }); };
  child.on("error", () => { started = false; finish(null); });
  child.on("close", code => finish(code));
 });
}

/**
 * The playlist is downloaded in parts of 50 songs: a part keeps its songs if a later part fails, a restart carries on
 * from the part it was on, and the parts are joined in order at the end. Inside a part the driver (musicDownloadDriver.py)
 * saves each song as it goes and skips the ones an interrupted run already saved.
 */
async function downloadInParts(active: Job, dir: string, tracks: DownloadTrack[]) {
 const parts = splitParts(tracks);
 const partDir = (index: number) => parts.length > 1 ? join(dir, `part-${String(index + 1).padStart(3, "0")}`) : dir;
 let output = "", emptyInARow = 0;
 const fail = async (message: string) => { if (active.state === "running") { active.state = "failed"; active.message = message; } await markStopped(active.id); };
 for (let index = 0; index < parts.length && active.state === "running"; index++) {
  const label = parts.length > 1 ? `Part ${index + 1} of ${parts.length}: ` : "";
  const out = partDir(index);
  // A part that finished before the app was closed is kept; an interrupted one carries on with the songs it has not saved.
  if (await exists(join(out, "part-done"))) continue;
  const csv = join(out, "playlist.csv");
  let driver: string;
  const have = join(out, "have.json");
  try { await mkdir(out, { recursive: true }); await writeFile(csv, playlistCsv(parts[index]), "utf8"); await writeFile(have, JSON.stringify(await songsOnCar(out)), "utf8"); driver = await writeDriver(); }
  catch { return fail("Could not create the download folder."); }
  if (active.state !== "running") return;
  active.message = `${label}Starting the download…`;
  const result = await runPart(active, driver, csv, out, label, await readQuality(), have);
  output = result.output;
  if (quitting) return;
  if (!result.started) return fail("Could not start CSVMusic. Install it in Settings > System.");
  if (active.state !== "running") { if (active.message !== "Download cancelled.") await markStopped(active.id); return; }
  const found = (await partSongs(out)).length;
  // The network dropped (out of range, car switched to another network): wait for it and do this part again. The songs it
  // saved are kept, so only the rest are downloaded.
  if (result.code !== 0 && !isOnline()) {
   active.message = `${label}Waiting for a network connection to continue…`;
   while (active.state === "running" && !isOnline()) await wait(NETWORK_CHECK_MS);
   index--;
   continue;
  }
  await writeDurable(join(out, "part-done"), String(result.code ?? "")).catch((): void => {});
  emptyInARow = found ? 0 : emptyInARow + 1;
  // Several parts in a row with nothing saved means something is wrong for every song (YouTube blocking): stop.
  if (emptyInARow >= MAX_EMPTY_PARTS && index < parts.length - 1) break;
 }
 if (active.state !== "running") return;
 const songs: LocalPlaylist["tracks"] = [];
 let failedParts = 0;
 for (let index = 0; index < parts.length; index++) {
  const out = partDir(index);
  songs.push(...await partSongs(out));
  const code = await readFile(join(out, "part-done"), "utf8").catch((): string => "missing");
  if (code !== "0") failedParts++;
 }
 if (!songs.length) return fail(output.includes("No module named") ? "CSVMusic is not installed. Install it in Settings > System." : `Download failed. ${output.trim().split(/\r?\n/).slice(-1)[0] || "No songs were saved."}`);
 const playlist = { name: active.name, tracks: songs, ...(active.source ? { source: active.source } : {}) };
 const state = failedParts ? "partial" : "complete";
 const message = failedParts ? `${songs.length} of ${tracks.length} songs downloaded; some were skipped or failed. Details: ${dir}` : `${songs.length} songs downloaded.`;
 // Saved before the download shows as finished, so the library never sees it finished without its result on disk.
 await writeDurable(join(dir, "result.json"), JSON.stringify({ ...active, playlist, state, message })).catch((): void => {});
 Object.assign(active, { playlist, state, message });
}

/**
 * The songs one part saved, from the playlist the driver rewrites after each song. If that file is missing or empty (the
 * power went while an older build was writing it), the songs in the folder are listed by name instead.
 */
async function partSongs(out: string): Promise<LocalPlaylist["tracks"]> {
 try {
  const folder = join(out, "Playlist");
  const names = await readdir(folder);
  const file = names.find(f => f.toLowerCase().endsWith(".m3u8"));
  const listed = file ? parsePlaylist(await readFile(join(folder, file), "utf8"), join(folder, file)).tracks : [];
  if (listed.length) return listed;
  const songs = names.filter(f => /\.(m4a|mp3)$/i.test(f) && !f.startsWith(".")).sort((a, b) => a.localeCompare(b));
  return songs.length ? parsePlaylist(songs.join("\n"), join(folder, "Playlist.m3u8")).tracks : [];
 } catch { return []; }
}
/**
 * Every song file in the car's downloads except the part being downloaded into. The driver takes a song from here instead
 * of downloading it again: the same song in another playlist, or every song of an older copy when a playlist is updated.
 */
export async function songsOnCar(except: string): Promise<string[]> {
 const found: string[] = [];
 const walk = async (dir: string) => {
  if (dir === except) return;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch((): import("fs").Dirent[] => [])) {
   if (entry.name.startsWith(".")) continue;
   const path = join(dir, entry.name);
   if (entry.isDirectory()) await walk(path);
   else if (/\.(m4a|mp3)$/i.test(entry.name)) found.push(path);
  }
 };
 await walk(root());
 return found;
}
/** The part folders of a download in order, or the download's own folder when it had only one part. */
async function partFolders(dir: string): Promise<string[]> {
 const parts = (await readdir(dir).catch((): string[] => [])).filter(name => /^part-\d+$/.test(name)).sort();
 return parts.length ? parts.map(name => join(dir, name)) : [dir];
}
export interface DiskDownload { id: string; name: string; source?: Source; state: "downloading" | "complete" | "partial"; tracks: LocalPlaylist["tracks"] }
/**
 * Every download as it is on disk, the one in progress included with the songs saved so far. The library is rebuilt from
 * this, so songs show while they download and a download is not lost when the library's own copy was (the car switched
 * off before it was saved). Cancelled downloads, and ones with no songs yet, are left out.
 */
export async function downloadsOnDisk(): Promise<DiskDownload[]> {
 const found: DiskDownload[] = [];
 for (const id of await downloadIds()) {
  const dir = join(root(), id);
  let saved: { id?: unknown; name?: unknown; source?: unknown; tracks?: unknown };
  try { saved = JSON.parse(await readFile(join(dir, "job.json"), "utf8")); } catch { continue; }
  if (saved.id !== id || typeof saved.name !== "string") continue;
  const finished = await exists(join(dir, "result.json"));
  if (!finished && await exists(join(dir, "stopped"))) continue;
  const tracks: LocalPlaylist["tracks"] = [];
  let failedParts = 0;
  for (const out of await partFolders(dir)) {
   tracks.push(...await partSongs(out));
   if (await readFile(join(out, "part-done"), "utf8").catch((): string => "missing") !== "0") failedParts++;
  }
  if (!tracks.length) continue;
  const state = !finished ? "downloading" : failedParts ? "partial" : "complete";
  const source = parseSource(saved.source);
  found.push({ id, name: saved.name, ...(source ? { source } : {}), state, tracks });
 }
 return found;
}
const markStopped = (id: string) => writeDurable(join(root(), id, "stopped"), "").catch((): void => {});
