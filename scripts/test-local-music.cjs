const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const filename = path.resolve("src/localMusicMain.ts");
const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
const originalRequire = loaded.require.bind(loaded);
// Tag reading has its own test; playlist parsing does not need it.
loaded.require = name => name === "./lib/audioTags" ? {} : originalRequire(name);
loaded._compile(code, filename);
const result = loaded.exports.parsePlaylist("\ufeff#EXTM3U\n#EXTINF:123,Example\nSongs/one.mp3\nhttps://example.com/two.mp3\nSongs/two.FLAC\nother.txt\n", path.resolve("music/list.m3u"));
assert.equal(result.name, "list");
assert.deepEqual(result.tracks.map(t => t.name), ["one", "two"]);
assert.equal(result.tracks[0].path, path.resolve("music/Songs/one.mp3"));
console.log("Local playlist import passed");
