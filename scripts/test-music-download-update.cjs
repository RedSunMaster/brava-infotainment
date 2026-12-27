// Updating a downloaded playlist works on the same download: only new songs are downloaded, removed ones are deleted.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const EventEmitter = require("node:events");
const ts = require("typescript");
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "brava-music-update-"));
const filename = path.resolve("src/musicDownloadMain.ts");
const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
/** The real durableFile.ts, which saves the module's files. */
const durable = (() => {
 const loaded = new Module(path.resolve("src/durableFile.ts"), module);
 loaded._compile(ts.transpileModule(fs.readFileSync("src/durableFile.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, loaded.id);
 return loaded.exports;
})();
let online = true;
let spawned = [];
const child = () => spawned[spawned.length - 1];
/** Loads the module afresh, as a restart of the app does. */
function start() {
 const handlers = {}, appEvents = {};
 const loaded = new Module(filename, module);
 loaded.filename = filename;
 loaded.paths = module.paths;
 const originalRequire = loaded.require.bind(loaded);
 loaded.require = name => {
  if (name === "electron") return { app: { getPath: () => testDir, on: (event, fn) => { appEvents[event] = fn; } }, net: { isOnline: () => online, fetch: async () => ({ ok: true }) }, ipcMain: { handle: (key, fn) => { handlers[key] = fn; } } };
  if (name === "child_process") return { spawn: (_python, args) => { const c = new EventEmitter(); c.args = args; c.kill = () => { c.killed = true; setImmediate(() => c.emit("close", null)); }; c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); spawned.push(c); return c; } };
  if (name === "./durableFile") return durable;
  if (name === "./musicDownloadDriver.py?raw") return { __esModule: true, default: "# Brava driver" };
  if (name === "./downloaderSetupMain") return { downloaderCommand: () => ({ python: "python", env: {} }) };
  if (name === "./localMusicMain") return { parsePlaylist: (contents, file) => ({ name: "Playlist", tracks: contents.split("\n").filter(l => l && !l.startsWith("#")).map(l => ({ path: path.join(path.dirname(file), l), name: l })) }) };
  return originalRequire(name);
 };
 loaded._compile(code, filename);
 loaded.exports.registerMusicDownloadIpc();
 return { handlers, appEvents };
}
const waitFor = async (check, what) => { for (let i = 0; i < 400; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error("Timed out waiting for " + what); };
const finishPart = (part, exit = 0) => {
 const out = child().args[child().args.indexOf("--out") + 1];
 fs.mkdirSync(path.join(out, "Playlist"), { recursive: true });
 fs.writeFileSync(path.join(out, "Playlist", "Playlist.m3u8"), `#EXTM3U\np${part}.mp3\n`);
 child().emit("close", exit);
};
const track = name => ({ name: `Song ${name}`, artists: "Artist", uri: `spotify:track:${name}`, durationMs: 120000 });
const file = name => `Artist - Song ${name}.m4a`;
/** The driver saves the given songs into the part it was run on. */
const save = (names, exit = 0) => {
 const out = child().args[child().args.indexOf("--out") + 1];
 fs.mkdirSync(path.join(out, "Playlist"), { recursive: true });
 for (const name of names) fs.writeFileSync(path.join(out, "Playlist", file(name)), "audio");
 fs.writeFileSync(path.join(out, "Playlist", "Playlist.m3u8"), `#EXTM3U\n${names.map(file).join("\n")}\n`);
 child().emit("close", exit);
 return out;
};
const names = tracks => tracks.map(t => path.basename(t.path));
const source = { kind: "playlist", id: "p1", name: "Road Trip" };

(async () => {
 let app = start();
 const first = await app.handlers["music-download:start"]({}, "Road Trip", ["A", "B", "C"].map(track), source);
 await waitFor(() => spawned.length === 1, "the download");
 const firstOut = save(["A", "B", "C"]);
 await waitFor(() => first.state !== "running", "the download to finish");
 assert.equal(first.state, "complete");
 const dir = path.join(testDir, "offline-music", first.id);

 // A taken out, D added: only D is downloaded, into the same download.
 spawned = [];
 const update = await app.handlers["music-download:start"]({}, "Road Trip", ["B", "D", "C"].map(track), source, first.id);
 assert.equal(update.id, first.id, "the same download is updated, not a new one made");
 await waitFor(() => spawned.length === 1, "the new songs' download");
 const out = child().args[child().args.indexOf("--out") + 1];
 assert.ok(out.startsWith(dir + path.sep), "new songs go into the download's own folder");
 const csv = fs.readFileSync(child().args[child().args.indexOf("--csv") + 1], "utf8");
 assert.match(csv, /Song D/);
 assert.doesNotMatch(csv, /Song [ABC]/, "songs already on the car are not downloaded again");
 // Until the update finishes the playlist plays as it was.
 let disk = await app.handlers["music-download:library"]();
 assert.deepEqual(disk.map(d => [d.id, d.state]), [[first.id, "complete"]]);
 assert.deepEqual(names(disk[0].tracks), ["A", "B", "C"].map(file));
 save(["D"]);
 await waitFor(() => update.state !== "running", "the update to finish");
 assert.equal(update.state, "complete");
 assert.match(update.message, /1 added, 1 removed/);
 assert.deepEqual(names(update.playlist.tracks), ["B", "D", "C"].map(file), "songs are in the playlist's new order");
 assert.ok(!fs.existsSync(path.join(firstOut, "Playlist", file("A"))), "the song taken out is deleted");
 assert.ok(fs.existsSync(path.join(firstOut, "Playlist", file("B"))));
 assert.ok(!fs.existsSync(path.join(dir, "update.json")));
 disk = await app.handlers["music-download:library"]();
 assert.deepEqual(disk.map(d => d.id), [first.id], "still one download");
 assert.equal(disk[0].state, "complete");
 assert.deepEqual(names(disk[0].tracks), ["B", "D", "C"].map(file));

 // Nothing changed: nothing is downloaded.
 spawned = [];
 const same = await app.handlers["music-download:start"]({}, "Road Trip", ["B", "D", "C"].map(track), source, first.id);
 await waitFor(() => same.state !== "running", "the empty update");
 assert.equal(spawned.length, 0);
 assert.match(same.message, /no changes/);

 // The car is switched off during an update: it carries on in the same folder on the next start. (The library has taken
 // in the finished download, as it does each time.)
 await app.handlers["music-download:ack"]({}, first.id);
 const interrupted = await app.handlers["music-download:start"]({}, "Road Trip", ["E", "B", "D", "C"].map(track), source, first.id);
 await waitFor(() => spawned.length === 1, "the interrupted update");
 const before = child().args[child().args.indexOf("--out") + 1];
 app.appEvents["before-quit"]();
 await new Promise(resolve => setTimeout(resolve, 20));
 assert.equal(interrupted.state, "running");
 spawned = [];
 app = start();
 const resumed = await app.handlers["music-download:status"]();
 assert.equal(resumed.id, first.id);
 assert.equal(resumed.update, true);
 await waitFor(() => spawned.length === 1, "the resumed update");
 assert.equal(child().args[child().args.indexOf("--out") + 1], before, "the update carries on in the same folder");
 save(["E"]);
 await waitFor(() => resumed.state !== "running", "the resumed update to finish");
 assert.deepEqual(names(resumed.playlist.tracks), ["E", "B", "D", "C"].map(file));

 // A cancelled update leaves the playlist as it was and is not started again.
 spawned = [];
 await app.handlers["music-download:ack"]({}, first.id);
 await app.handlers["music-download:dismiss"]({}, first.id);
 const cancelled = await app.handlers["music-download:start"]({}, "Road Trip", ["F"].map(track), source, first.id);
 await waitFor(() => spawned.length === 1, "the update to cancel");
 await app.handlers["music-download:cancel"]();
 await new Promise(resolve => setTimeout(resolve, 20));
 assert.equal(cancelled.state, "failed");
 disk = await app.handlers["music-download:library"]();
 assert.deepEqual(names(disk[0].tracks), ["E", "B", "D", "C"].map(file));
 assert.equal(disk[0].state, "complete");
 spawned = [];
 app = start();
 assert.equal(await app.handlers["music-download:status"](), null);
 assert.equal(spawned.length, 0);
 // Songs an update could not save are tried again by the next one, and it is not finished until they are.
 for (const saved of [[], [], ["G"]]) {
  spawned = [];
  const retry = await app.handlers["music-download:start"]({}, "Road Trip", ["G", "E", "B", "D", "C"].map(track), source, first.id);
  await waitFor(() => spawned.length === 1, "the missing song to be tried");
  if (saved.length) save(saved); else child().emit("close", 1);
  await waitFor(() => retry.state !== "running", "the retry to finish");
  assert.equal(retry.state, saved.length ? "complete" : "partial");
 }
 // A song taken out and later put back is downloaded again, though the update that first added it went well.
 spawned = [];
 const without = await app.handlers["music-download:start"]({}, "Road Trip", ["E", "B", "D", "C"].map(track), source, first.id);
 await waitFor(() => without.state !== "running", "the song to be taken out");
 assert.equal(spawned.length, 0);
 const back = await app.handlers["music-download:start"]({}, "Road Trip", ["G", "E", "B", "D", "C"].map(track), source, first.id);
 await waitFor(() => spawned.length === 1, "the song to be downloaded again");
 child().emit("close", 1);
 await waitFor(() => back.state !== "running", "the update to end");
 assert.equal(back.state, "partial", "a song whose file is gone is not counted as saved");
 assert.deepEqual(names(back.playlist.tracks), ["E", "B", "D", "C"].map(file));

 // A song left empty by a power cut is downloaded again by an update.
 fs.writeFileSync(path.join(firstOut, "Playlist", file("B")), "");
 spawned = [];
 const mended = await app.handlers["music-download:start"]({}, "Road Trip", ["E", "B", "D", "C"].map(track), source, first.id);
 await waitFor(() => spawned.length === 1, "the empty song's download");
 save(["B"]);
 await waitFor(() => mended.state !== "running", "the empty song to be replaced");
 assert.equal(mended.state, "complete");
 assert.ok(mended.playlist.tracks.every(t => fs.statSync(t.path).size > 0));
 console.log("Updating downloads passed");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
 if (!path.resolve(testDir).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
 fs.rmSync(testDir, { recursive: true, force: true });
});
