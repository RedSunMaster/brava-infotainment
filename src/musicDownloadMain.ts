import { app, ipcMain } from "electron";
import { spawn } from "child_process";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";
import { parsePlaylist, type LocalPlaylist } from "./localMusicMain";
import { downloaderCommand } from "./downloaderSetupMain";

interface DownloadTrack { name: string; artists: string; durationMs: number; uri: string }
interface Source { kind: "playlist" | "album" | "liked"; id: string; name: string }
interface Job { source?: Source; id: string; name: string; state: "running" | "complete" | "partial" | "failed"; message: string; playlist?: LocalPlaylist }
let job: Job | null = null;
let activeChild: { kill: () => unknown } | null = null;
const IDLE_LIMIT_MS = 10 * 60 * 1000;
/** Songs handed to CSVMusic at a time. Its silent search of one part takes a minute or two, well inside the idle limit. */
const PART_SIZE = 50;
const MAX_EMPTY_PARTS = 3;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const root = () => join(app.getPath("userData"), "offline-music");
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
 ipcMain.handle("music-download:status", async () => { if (!job) job = await findUnimported(); return job; });
 ipcMain.handle("music-download:ack", async (_event, id: unknown) => { if (typeof id === "string" && ID_PATTERN.test(id)) await writeFile(join(root(), id, "imported"), "", "utf8").catch((): void => {}); });
 ipcMain.handle("music-download:dismiss", async (_event, id: unknown) => {
  if (typeof id !== "string" || !ID_PATTERN.test(id) || job?.id !== id || job.state === "running") return;
  if (job.playlist) await writeFile(join(root(), id, "imported"), "", "utf8").catch((): void => {});
  job = null;
 });
 ipcMain.handle("music-download:cancel", () => {
  if (job?.state !== "running") return;
  job.state = "failed"; job.message = "Download cancelled.";
  activeChild?.kill();
 });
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
  try { await mkdir(dir, { recursive: true }); }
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
/** Runs CSVMusic on one part. Its progress is shown with the part number when there is more than one. */
function runPart(active: Job, csv: string, out: string, label: string): Promise<PartResult> {
 return new Promise(resolve => {
  const { python, env } = downloaderCommand();
  const child = spawn(python, ["-u", "-m", "csvmusic.download_csv", "--csv", csv, "--out", out, "--format", "mp3"], { windowsHide: true, env });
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
 * CSVMusic looks up every song on YouTube Music before it downloads any, without printing anything, and only writes the
 * playlist at the end. On a big playlist that silent search outlasts the idle limit (or hits YouTube's rate limits), and
 * nothing is saved. So the playlist is downloaded in parts: each part reports progress soon, keeps its songs if a later
 * part fails, and the parts are joined in order at the end.
 */
async function downloadInParts(active: Job, dir: string, tracks: DownloadTrack[]) {
 const parts = splitParts(tracks);
 const songs: LocalPlaylist["tracks"] = [];
 let output = "", failedParts = 0, emptyInARow = 0;
 for (let index = 0; index < parts.length && active.state === "running"; index++) {
  const label = parts.length > 1 ? `Part ${index + 1} of ${parts.length}: ` : "";
  const out = parts.length > 1 ? join(dir, `part-${String(index + 1).padStart(3, "0")}`) : dir;
  const csv = join(out, "playlist.csv");
  try { await mkdir(out, { recursive: true }); await writeFile(csv, playlistCsv(parts[index]), "utf8"); }
  catch { if (active.state === "running") { active.state = "failed"; active.message = "Could not create the download folder."; } return; }
  if (active.state !== "running") return;
  active.message = `${label}Starting CSVMusic…`;
  const result = await runPart(active, csv, out, label);
  output = result.output;
  if (!result.started) { if (active.state === "running") { active.state = "failed"; active.message = "Could not start CSVMusic. Install it in Settings > System."; } return; }
  if (active.state !== "running") return;
  let found = 0;
  try {
   const folder = join(out, "Playlist");
   const file = (await readdir(folder)).find(f => f.toLowerCase().endsWith(".m3u8"));
   if (file) { const part = parsePlaylist(await readFile(join(folder, file), "utf8"), join(folder, file)); songs.push(...part.tracks); found = part.tracks.length; }
  } catch { /* This part saved nothing. */ }
  if (result.code !== 0) failedParts++;
  emptyInARow = found ? 0 : emptyInARow + 1;
  // Several parts in a row with nothing saved means something is wrong for every song (YouTube blocking, no network): stop.
  if (emptyInARow >= MAX_EMPTY_PARTS && index < parts.length - 1) { failedParts += parts.length - index - 1; break; }
 }
 if (active.state !== "running") return;
 if (!songs.length) {
  active.state = "failed";
  active.message = output.includes("No module named") ? "CSVMusic is not installed. Install it in Settings > System." : `Download failed. ${output.trim().split(/\r?\n/).slice(-1)[0] || "No songs were saved."}`;
  return;
 }
 active.playlist = { name: active.name, tracks: songs, ...(active.source ? { source: active.source } : {}) };
 active.state = failedParts ? "partial" : "complete";
 active.message = failedParts ? `${songs.length} of ${tracks.length} songs downloaded; some were skipped or failed. Details: ${dir}` : `${songs.length} songs downloaded.`;
 await writeFile(join(dir, "result.json"), JSON.stringify(active), "utf8").catch((): void => {});
}
