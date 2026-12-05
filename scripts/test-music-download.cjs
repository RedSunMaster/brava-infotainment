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
const filename = path.resolve("src/musicDownloadMain.ts");
const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
const originalRequire = loaded.require.bind(loaded);
loaded.require = name => {
 if (name === "electron") return { app: { getPath: () => testDir }, ipcMain: { handle: (key, fn) => { handlers[key] = fn; } } };
 if (name === "child_process") return { spawn: () => { child = new EventEmitter(); child.kill = () => { child.killed = true; setImmediate(() => child.emit("close", null)); }; child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); return child; } };
 if (name === "./downloaderSetupMain") return { downloaderCommand: () => ({ python: "python", env: {} }) };
 if (name === "./localMusicMain") return { parsePlaylist: () => ({ name: "Playlist", tracks: [{ path: "song.mp3", name: "Song" }] }) };
 return originalRequire(name);
};
loaded._compile(code, filename);
loaded.exports.registerMusicDownloadIpc();
(async () => {
 const track = { name: 'A "song", yes', artists: "Artist", uri: "spotify:track:123", durationMs: 120000 };
 const job = await handlers["music-download:start"]({}, "Road Trip", [track]);
 assert.equal(job.state, "running");
 const dir = path.join(testDir, "offline-music", job.id);
 assert.match(fs.readFileSync(path.join(dir, "playlist.csv"), "utf8"), /"A ""song"", yes"/);
 await assert.rejects(handlers["music-download:start"]({}, "Other", [track]), /already downloading/);
 fs.mkdirSync(path.join(dir, "Playlist"));
 fs.writeFileSync(path.join(dir, "Playlist", "Playlist.m3u8"), "#EXTM3U\nsong.mp3\n");
 child.emit("close", 2);
 for (let i = 0; i < 100 && job.state === "running"; i++) await new Promise(resolve => setTimeout(resolve, 5));
 assert.equal(job.state, "partial");
 assert.equal(job.playlist.name, "Road Trip");
 assert.equal(job.playlist.tracks.length, 1);
 assert.ok(fs.existsSync(path.join(dir, "result.json")), "result is saved for recovery");
 // Simulate a restart before the library saved the playlist: the finished job is found again.
 await handlers["music-download:dismiss"]({}, "not-an-id");
 await handlers["music-download:ack"]({}, job.id);
 assert.ok(fs.existsSync(path.join(dir, "imported")));
 await handlers["music-download:dismiss"]({}, job.id);
 assert.equal(await handlers["music-download:status"](), null);
 // Cancel stops a running download and does not import anything.
 const second = await handlers["music-download:start"]({}, "Second", [track]);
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
 console.log("CSVMusic handoff and partial import passed");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
 if (!path.resolve(testDir).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw new Error("Unexpected test directory");
 fs.rmSync(testDir, { recursive: true, force: true });
});
