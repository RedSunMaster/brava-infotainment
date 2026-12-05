import { dialog, ipcMain } from "electron";
import { open, readFile } from "fs/promises";
import { basename, dirname, extname, isAbsolute, resolve } from "path";
import { fileURLToPath } from "url";
import { readTags, type AudioTags } from "./lib/audioTags";

const audioExtensions = new Set([".mp3", ".m4a", ".aac", ".wav", ".ogg", ".flac"]);
export interface LocalPlaylist { name: string; tracks: { path: string; name: string }[] }
const track = (path: string) => ({ path, name: basename(path, extname(path)) });
export function parsePlaylist(contents: string, filename: string): LocalPlaylist {
 const tracks: LocalPlaylist["tracks"] = [];
 for (const line of contents.replace(/^\uFEFF/, "").split(/\r?\n/)) {
  const value = line.trim();
  if (!value || value.startsWith("#")) continue;
  let path: string;
  try {
   if (/^file:/i.test(value)) path = fileURLToPath(value);
   else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) continue;
   else path = isAbsolute(value) ? value : resolve(dirname(filename), value.replace(/\\/g, "/"));
  } catch { continue; }
  if (audioExtensions.has(extname(path).toLowerCase())) tracks.push(track(path));
 }
 return { name: basename(filename, extname(filename)), tracks };
}
export async function tagsFor(path: unknown): Promise<AudioTags> {
 if (typeof path !== "string" || !audioExtensions.has(extname(path).toLowerCase())) return {};
 try {
  const file = await open(path, "r");
  try {
   return await readTags(async (position, length) => { const buffer = new Uint8Array(length); const { bytesRead } = await file.read(buffer, 0, length, position); return buffer.subarray(0, bytesRead); });
  } finally { await file.close(); }
 } catch { return {}; }
}
export function registerLocalMusicIpc() {
 // Names only for lists; artwork is fetched for one track at a time.
 ipcMain.handle("local-music:tags", async (_event, paths: unknown) => {
  const out: Omit<AudioTags, "picture">[] = [];
  for (const path of Array.isArray(paths) ? paths.slice(0, 100) : []) { const { title, artist, album } = await tagsFor(path); out.push({ title, artist, album }); }
  return out;
 });
 ipcMain.handle("local-music:art", async (_event, path: unknown) => (await tagsFor(path)).picture ?? null);
 ipcMain.handle("local-music:files", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"], filters: [{ name: "Music", extensions: ["mp3", "m4a", "aac", "wav", "ogg", "flac"] }] });
  return result.canceled ? [] : result.filePaths.map(track);
 });
 ipcMain.handle("local-music:playlist", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: "Playlist", extensions: ["m3u", "m3u8"] }] });
  if (result.canceled || !result.filePaths[0]) return null;
  const filename = result.filePaths[0];
  return parsePlaylist(await readFile(filename, "utf8"), filename);
 });
 ipcMain.handle("local-music:read", async (_event, path: string) => {
  if (typeof path !== "string" || !audioExtensions.has(extname(path).toLowerCase())) throw new Error("Unsupported audio file");
  return readFile(path);
 });
}
