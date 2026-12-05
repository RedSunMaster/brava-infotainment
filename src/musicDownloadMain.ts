import { app, ipcMain } from "electron";
import { spawn } from "child_process";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "fs/promises";
import { delimiter, dirname, isAbsolute, join } from "path";
import { randomUUID } from "crypto";
import { parsePlaylist, type LocalPlaylist } from "./localMusicMain";

interface DownloadTrack { name: string; artists: string; durationMs: number; uri: string }
interface Source { kind: "playlist" | "album" | "liked"; id: string; name: string }
interface Job { source?: Source; id: string; name: string; state: "running" | "complete" | "partial" | "failed"; message: string; playlist?: LocalPlaylist }
let job: Job | null = null;
let activeChild: { kill: () => unknown } | null = null;
const IDLE_LIMIT_MS = 10 * 60 * 1000;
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
  const csv = join(dir, "playlist.csv");
  try { await mkdir(dir, { recursive: true }); await writeFile(csv, playlistCsv(tracks), "utf8"); }
  catch { active.state = "failed"; active.message = "Could not create the download folder."; throw new Error(active.message); }
  const python = process.env.CSVMUSIC_PYTHON || (process.platform === "win32" ? "python" : "python3");
  const child = spawn(python, ["-u", "-m", "csvmusic.download_csv", "--csv", csv, "--out", dir, "--format", "mp3"], { windowsHide: true, env: { ...process.env, PATH: isAbsolute(python) ? `${dirname(python)}${delimiter}${process.env.PATH || ""}` : process.env.PATH, PYTHONUNBUFFERED: "1" } });
  let output = "";
  activeChild = child;
  let idle: NodeJS.Timeout | undefined;
  const finish = () => { clearTimeout(idle); if (activeChild === child) activeChild = null; };
  const watch = () => { clearTimeout(idle); idle = setTimeout(() => { if (active.state === "running") { active.state = "failed"; active.message = "Download stopped: CSVMusic stopped responding."; child.kill(); } }, IDLE_LIMIT_MS); idle.unref?.(); };
  watch();
  const collect = (chunk: Buffer) => { watch(); output = (output + chunk.toString("utf8")).slice(-8000); const lines = output.trim().split(/\r?\n/); active.message = lines[lines.length - 1]?.slice(0, 250) || active.message; };
  child.stdout.on("data", collect); child.stderr.on("data", collect);
  child.on("error", () => { finish(); active.state = "failed"; active.message = "Could not start CSVMusic. Check the offline music setup."; });
  child.on("close", code => { finish(); void (async () => {
   if (active.state !== "running") return;
   try {
    const folder = join(dir, "Playlist");
    const file = (await readdir(folder)).find(f => f.toLowerCase().endsWith(".m3u8"));
    if (!file) throw new Error("No downloaded playlist was produced.");
    const playlist = parsePlaylist(await readFile(join(folder, file), "utf8"), join(folder, file));
    if (!playlist.tracks.length) throw new Error("No songs were downloaded.");
    active.playlist = { ...playlist, name: active.name, ...(active.source ? { source: active.source } : {}) };
    active.state = code === 0 ? "complete" : "partial";
    active.message = code === 0 ? `${playlist.tracks.length} songs downloaded.` : `${playlist.tracks.length} songs downloaded; some were skipped or failed. Details: ${folder}`;
    await writeFile(join(dir, "result.json"), JSON.stringify(active), "utf8").catch((): void => {});
   } catch { active.state = "failed"; active.message = output.includes("No module named") ? "CSVMusic is not installed. Check the offline music setup." : `Download failed. ${output.trim().split(/\r?\n/).slice(-1)[0] || "No songs were saved."}`; }
  })(); });
  return active;
 });
}
