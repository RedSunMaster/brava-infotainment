// A download the car was switched off during carries on from the part it was on, and one that lost the internet waits for it.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const EventEmitter = require("node:events");
const ts = require("typescript");
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "brava-music-resume-"));
const filename = path.resolve("src/musicDownloadMain.ts");
const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
/** The real durableFile.ts, which saves the module's files. */
const durable = (() => {
 const loaded = new Module(path.resolve("src/durableFile.ts"), module);
 loaded._compile(ts.transpileModule(fs.readFileSync("src/durableFile.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, loaded.id);
 return loaded.exports;
})();
let online = true;
/** Whether the internet answers. The hotspot's Wi-Fi stays joined (online) where the phone has no signal. */
let internet = true;
let probes = [];
let spawned = [];
const child = () => spawned[spawned.length - 1];
// The 15 seconds between looks for the network pass at once.
const realSetTimeout = setTimeout;
global.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms === 15_000 ? 5 : ms, ...rest);
/** Loads the module afresh, as a restart of the app does. */
function start() {
 const handlers = {}, appEvents = {};
 const loaded = new Module(filename, module);
 loaded.filename = filename;
 loaded.paths = module.paths;
 const originalRequire = loaded.require.bind(loaded);
 loaded.require = name => {
  if (name === "electron") return { app: { getPath: () => testDir, on: (event, fn) => { appEvents[event] = fn; } }, net: { isOnline: () => online, fetch: async (url, options) => { probes.push({ url, options }); if (!internet) throw new Error("net::ERR_INTERNET_DISCONNECTED"); return { ok: false, status: 404 }; } }, ipcMain: { handle: (key, fn) => { handlers[key] = fn; } } };
  if (name === "child_process") return { spawn: (_python, args) => { const c = new EventEmitter(); c.args = args; c.kill = () => { c.killed = true; setImmediate(() => c.emit("close", null)); }; c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); spawned.push(c); return c; } };
  if (name === "./durableFile") return durable;
  if (name === "./musicDownloadDriver.py?raw") return { __esModule: true, default: "# Brava driver" };
  if (name === "./downloaderSetupMain") return { downloaderCommand: () => ({ python: "python", env: {} }) };
  if (name === "./localMusicMain") return { parsePlaylist: (contents, file) => ({ name: "Playlist", tracks: contents.split("\n").filter(l => l && !l.startsWith("#")).map(l => ({ path: path.join(path.dirname(file), l), name: l })) }) };
  return originalRequire(name);
 };
 loaded._compile(code, filename);
 loaded.exports.registerMusicDownloadIpc();
 return { handlers, appEvents, songsOnCar: loaded.exports.songsOnCar };
}
const waitFor = async (check, what) => { for (let i = 0; i < 400; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error("Timed out waiting for " + what); };
const finishPart = (part, exit = 0) => {
 const out = child().args[child().args.indexOf("--out") + 1];
 fs.mkdirSync(path.join(out, "Playlist"), { recursive: true });
 fs.writeFileSync(path.join(out, "Playlist", `p${part}.mp3`), "audio");
 fs.writeFileSync(path.join(out, "Playlist", "Playlist.m3u8"), `#EXTM3U\np${part}.mp3\n`);
 child().emit("close", exit);
};
const track = i => ({ name: `Song ${i}`, artists: "Artist", uri: `spotify:track:${i}`, durationMs: 120000 });
const many = Array.from({ length: 120 }, (_, i) => track(i));

(async () => {
 // Part 1 finishes, then the car is switched off during part 2.
 let app = start();
 const first = await app.handlers["music-download:start"]({}, "Road Trip", many, { kind: "playlist", id: "p1", name: "Road Trip" });
 await waitFor(() => spawned.length === 1, "part 1");
 finishPart(1);
 await waitFor(() => spawned.length === 2, "part 2");
 // The driver had saved one song of part 2 when the car was switched off.
 const saved = path.join(child().args[child().args.indexOf("--out") + 1], "Playlist", "Artist - Song 50.m4a");
 fs.mkdirSync(path.dirname(saved), { recursive: true });
 fs.writeFileSync(saved, "audio");
 app.appEvents["before-quit"]();
 assert.ok(child().killed, "the running part is stopped when the app quits");
 await new Promise(resolve => setTimeout(resolve, 20));
 const dir = path.join(testDir, "offline-music", first.id);
 assert.ok(fs.existsSync(path.join(dir, "part-001", "part-done")));
 assert.ok(!fs.existsSync(path.join(dir, "part-002", "part-done")), "an interrupted part is not counted as done");
 // The library lists the songs saved so far, from the parts' playlists or, with none written yet, the songs in the folder.
 let disk = await app.handlers["music-download:library"]();
 assert.equal(disk.length, 1);
 assert.equal(disk[0].id, first.id);
 assert.equal(disk[0].state, "downloading");
 assert.deepEqual(disk[0].source, { kind: "playlist", id: "p1", name: "Road Trip" });
 assert.deepEqual(disk[0].tracks.map(t => t.name), ["p1.mp3", "Artist - Song 50.m4a"]);

 // Next start, with no network yet: nothing resumes until there is one.
 spawned = [];
 online = false;
 app = start();
 assert.equal(await app.handlers["music-download:status"](), null);
 online = true;
 const resumed = await app.handlers["music-download:status"]();
 assert.equal(resumed.id, first.id);
 assert.equal(resumed.state, "running");
 assert.deepEqual(resumed.source, { kind: "playlist", id: "p1", name: "Road Trip" });
 await waitFor(() => spawned.length === 1, "the resumed part");
 assert.equal(child().args[child().args.indexOf("--out") + 1], path.join(dir, "part-002"), "part 1 is not downloaded again");
 assert.ok(fs.existsSync(saved), "songs an interrupted part saved are kept, so the driver skips them");
 finishPart(2);
 await waitFor(() => spawned.length === 2, "part 3");
 finishPart(3);
 await waitFor(() => resumed.state !== "running", "the resumed download to finish");
 assert.equal(resumed.state, "complete");
 assert.deepEqual(resumed.playlist.tracks.map(t => t.name), ["p1.mp3", "p2.mp3", "p3.mp3"]);
 assert.equal(resumed.playlist.name, "Road Trip");
 disk = await app.handlers["music-download:library"]();
 assert.equal(disk[0].state, "complete");
 assert.deepEqual(disk[0].tracks.map(t => t.name), ["p1.mp3", "p2.mp3", "p3.mp3"]);
 // The car switched off while result.json was being written (2026-12-08): the download is still listed from its parts.
 fs.writeFileSync(path.join(dir, "result.json"), "");
 disk = await app.handlers["music-download:library"]();
 assert.equal(disk[0].state, "complete");
 assert.equal(disk[0].tracks.length, 3);
 await app.handlers["music-download:ack"]({}, first.id);
 await app.handlers["music-download:dismiss"]({}, first.id);
 assert.equal(await app.handlers["music-download:status"](), null, "a finished download is not started again");

 // Losing the network during a part waits for it instead of failing, and does that part again (for the songs it had not
 // saved yet), even when it saved some.
 spawned = [];
 const second = await app.handlers["music-download:start"]({}, "Drive", many);
 await waitFor(() => spawned.length === 1, "the second download");
 online = false;
 finishPart(1, 2);
 await waitFor(() => second.message.includes("Waiting for an internet connection"), "the waiting message");
 assert.equal(second.state, "running");
 assert.equal(probes.length, 0, "with no network joined there is nothing to ask the internet for");
 assert.ok(!fs.existsSync(path.join(testDir, "offline-music", second.id, "part-001", "part-done")));
 // Cancelled downloads stay cancelled after a restart.
 await app.handlers["music-download:cancel"]();
 online = true;
 await new Promise(resolve => setTimeout(resolve, 20));
 assert.equal(second.state, "failed");
 assert.deepEqual((await app.handlers["music-download:library"]()).map(d => d.id), [first.id], "a cancelled download is not listed");
 spawned = [];
 app = start();
 assert.equal(await app.handlers["music-download:status"](), null);
 assert.equal(spawned.length, 0);
 probes = [];

 // A mobile dead spot: the hotspot's Wi-Fi is still joined, but nothing answers. The part waits, then is done again.
 const third = await app.handlers["music-download:start"]({}, "Dead spot", many.slice(0, 60));
 await waitFor(() => spawned.length === 1, "the third download");
 const deadPart = child().args[child().args.indexOf("--out") + 1];
 internet = false;
 child().emit("close", 1);
 await waitFor(() => third.message.includes("Waiting for an internet connection"), "the wait in the dead spot");
 await waitFor(() => probes.length >= 3, "the internet to be looked for again");
 assert.ok(probes.every(p => p.options.method === "HEAD" && p.options.signal instanceof AbortSignal), "each look is small and has a time limit");
 assert.equal(third.state, "running");
 assert.equal(spawned.length, 1, "nothing is downloaded while there is no internet");
 assert.ok(!fs.existsSync(path.join(deadPart, "part-done")), "the part is not counted as done");
 internet = true;
 await waitFor(() => spawned.length === 2, "the part to be done again");
 assert.equal(child().args[child().args.indexOf("--out") + 1], deadPart);
 // It went well, so the internet is not looked for; a part that fails with the internet there is over.
 probes = [];
 finishPart(1);
 await waitFor(() => spawned.length === 3, "the last part");
 assert.equal(probes.length, 0);
 finishPart(2, 2);
 await waitFor(() => third.state !== "running", "the third download to finish");
 assert.equal(probes.length, 1);
 assert.equal(third.state, "partial");

 // Songs left empty by a power cut are not counted as saved, listed, or offered to other downloads.
 const emptied = path.join(deadPart, "Playlist", "p1.mp3");
 fs.writeFileSync(emptied, "");
 disk = await app.handlers["music-download:library"]();
 assert.deepEqual(disk.find(d => d.id === third.id).tracks.map(t => t.name), ["p2.mp3"]);
 const offered = await app.songsOnCar("");
 assert.ok(!offered.includes(emptied));
 assert.ok(offered.includes(path.join(path.dirname(deadPart), "part-002", "Playlist", "p2.mp3")));
 console.log("Resuming downloads passed");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
 if (!path.resolve(testDir).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
 fs.rmSync(testDir, { recursive: true, force: true });
});
