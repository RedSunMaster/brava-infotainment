const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const EventEmitter = require("node:events");
const ts = require("typescript");
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "brava-music-test-"));
const handlers = {};
let child;
let spawned = [];
const waitFor = async (check, what) => { for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error("Timed out waiting for " + what); };
/** The real durableFile.ts, which saves the module's files. */
const durable = (() => {
 const loaded = new Module(path.resolve("src/durableFile.ts"), module);
 loaded._compile(ts.transpileModule(fs.readFileSync("src/durableFile.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, loaded.id);
 return loaded.exports;
})();
const filename = path.resolve("src/musicDownloadMain.ts");
const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
const originalRequire = loaded.require.bind(loaded);
loaded.require = name => {
 if (name === "electron") return { app: { getPath: () => testDir }, net: { isOnline: () => true, fetch: async () => ({ ok: true }) }, ipcMain: { handle: (key, fn) => { handlers[key] = fn; } } };
 if (name === "child_process") return { spawn: (_python, args) => { child = new EventEmitter(); child.args = args; spawned.push(child); child.kill = () => { child.killed = true; setImmediate(() => child.emit("close", null)); }; child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); return child; } };
 if (name === "./durableFile") return durable;
 if (name === "./musicDownloadDriver.py?raw") return { __esModule: true, default: "# Brava driver" };
 if (name === "./downloaderSetupMain") return { downloaderCommand: () => ({ python: "python", env: {} }) };
 if (name === "./localMusicMain") return { parsePlaylist: (contents, file) => ({ name: "Playlist", tracks: contents.split("\n").filter(l => l && !l.startsWith("#")).map(l => ({ path: path.join(path.dirname(file), l), name: l })) }) };
 return originalRequire(name);
};
loaded._compile(code, filename);
loaded.exports.registerMusicDownloadIpc();
(async () => {
 const track = { name: 'A "song", yes', artists: "Artist", uri: "spotify:track:123", durationMs: 120000 };
 const job = await handlers["music-download:start"]({}, "Road Trip", [track]);
 assert.equal(job.state, "running");
 await waitFor(() => spawned.length === 1, "CSVMusic to start");
 const dir = path.join(testDir, "offline-music", job.id);
 // Brava's driver is written beside the downloader and run with the saved quality (normal until changed).
 assert.equal(child.args[1], path.join(testDir, "downloader", "brava_download.py"));
 assert.equal(fs.readFileSync(child.args[1], "utf8"), "# Brava driver");
 assert.equal(child.args[child.args.indexOf("--quality") + 1], "normal");
 assert.equal(await handlers["music-download:quality"](), "normal");
 assert.match(fs.readFileSync(path.join(dir, "playlist.csv"), "utf8"), /"A ""song"", yes"/);
 await assert.rejects(handlers["music-download:start"]({}, "Other", [track]), /already downloading/);
 fs.mkdirSync(path.join(dir, "Playlist"));
 fs.writeFileSync(path.join(dir, "Playlist", "song.mp3"), "audio");
 fs.writeFileSync(path.join(dir, "Playlist", "Playlist.m3u8"), "#EXTM3U\nsong.mp3\n");
 child.emit("close", 2);
 for (let i = 0; i < 100 && job.state === "running"; i++) await new Promise(resolve => setTimeout(resolve, 5));
 assert.equal(job.state, "partial");
 assert.equal(job.playlist.name, "Road Trip");
 assert.equal(job.playlist.tracks.length, 1);
 for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, "result.json")); i++) await new Promise(resolve => setTimeout(resolve, 5));
 assert.ok(fs.existsSync(path.join(dir, "result.json")), "result is saved for recovery");
 // Simulate a restart before the library saved the playlist: the finished job is found again.
 await handlers["music-download:dismiss"]({}, "not-an-id");
 await handlers["music-download:ack"]({}, job.id);
 assert.ok(fs.existsSync(path.join(dir, "imported")));
 await handlers["music-download:dismiss"]({}, job.id);
 assert.equal(await handlers["music-download:status"](), null);
 // Cancel stops a running download and does not import anything.
 const second = await handlers["music-download:start"]({}, "Second", [track]);
 await waitFor(() => spawned.length === 2, "the second download to start");
 await handlers["music-download:cancel"]();
 await new Promise(resolve => setTimeout(resolve, 20));
 assert.ok(child.killed);
 assert.equal(second.state, "failed");
 assert.equal(second.message, "Download cancelled.");
 assert.equal(second.playlist, undefined);
 // Storage is reported per download, and clearing removes every finished one.
 assert.ok((await handlers["music-download:storage"]())[job.id] > 0);
 // Removing a playlist deletes its files.
 assert.equal(await handlers["music-download:delete"]({}, "../x"), false);
 assert.equal(await handlers["music-download:delete"]({}, job.id), true);
 assert.ok(!fs.existsSync(dir));
 await handlers["music-download:clear"]();
 assert.deepEqual(await handlers["music-download:storage"](), {});
 // Data saver applies to the parts started after it is chosen; anything else is ignored.
 await handlers["music-download:set-quality"]({}, "low");
 await handlers["music-download:set-quality"]({}, "best");
 assert.equal(await handlers["music-download:quality"](), "low");
 // A big playlist is downloaded in parts of 50, in order, and the songs of every part are joined.
 spawned = [];
 const many = Array.from({ length: 120 }, (_, i) => ({ ...track, name: `Song ${i}`, uri: `spotify:track:${i}` }));
 const big = await handlers["music-download:start"]({}, "Big", many);
 const bigDir = path.join(testDir, "offline-music", big.id);
 for (let part = 1; part <= 3; part++) {
  await waitFor(() => spawned.length === part, `part ${part}`);
  const out = child.args[child.args.indexOf("--out") + 1];
  assert.equal(out, path.join(bigDir, `part-00${part}`));
  assert.equal(child.args[child.args.indexOf("--quality") + 1], "low");
  const rows = fs.readFileSync(child.args[child.args.indexOf("--csv") + 1], "utf8").trim().split("\r\n").length - 1;
  assert.equal(rows, part < 3 ? 50 : 20);
  child.stdout.emit("data", Buffer.from("Matched: 50 | Skipped: 0\n"));
  assert.equal(big.message, `Part ${part} of 3: Matched: 50 | Skipped: 0`);
  fs.mkdirSync(path.join(out, "Playlist"));
  for (const song of ["a", "b"]) fs.writeFileSync(path.join(out, "Playlist", `p${part}-${song}.mp3`), "audio");
  fs.writeFileSync(path.join(out, "Playlist", "Playlist.m3u8"), `#EXTM3U\np${part}-a.mp3\np${part}-b.mp3\n`);
  child.emit("close", part === 2 ? 2 : 0);
 }
 await waitFor(() => big.state !== "running", "the big download to finish");
 assert.equal(big.state, "partial", "a part with failures makes the whole download partial");
 assert.deepEqual(big.playlist.tracks.map(t => t.name), ["p1-a.mp3", "p1-b.mp3", "p2-a.mp3", "p2-b.mp3", "p3-a.mp3", "p3-b.mp3"]);
 assert.match(big.message, /^6 of 120 songs downloaded/);
 await handlers["music-download:dismiss"]({}, big.id);
 // Parts that save nothing three times in a row stop the download instead of trying every part.
 spawned = [];
 const blocked = await handlers["music-download:start"]({}, "Blocked", many.concat(many));
 for (let part = 1; part <= 3; part++) { await waitFor(() => spawned.length === part, `blocked part ${part}`); child.stdout.emit("data", Buffer.from("[FAIL] blocked\n")); child.emit("close", 2); }
 await waitFor(() => blocked.state !== "running", "the blocked download to stop");
 assert.equal(spawned.length, 3);
 assert.equal(blocked.state, "failed");
 assert.equal(blocked.message, "Download failed. [FAIL] blocked");
 // Cancelling between parts stops before the next part starts.
 spawned = [];
 const stopped = await handlers["music-download:start"]({}, "Stopped", many);
 await waitFor(() => spawned.length === 1, "the first part");
 await handlers["music-download:cancel"]();
 await new Promise(resolve => setTimeout(resolve, 30));
 assert.equal(spawned.length, 1);
 assert.equal(stopped.state, "failed");
 assert.equal(stopped.message, "Download cancelled.");
 assert.deepEqual(loaded.exports.splitParts([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
 console.log("CSVMusic handoff and partial import passed");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
 if (!path.resolve(testDir).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
 fs.rmSync(testDir, { recursive: true, force: true });
});
