// A song that cannot be read or decoded is skipped, and playback stops after three in a row.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

/** Just enough of React to run the hook: state and refs live by position, and effects run once, after the first render. */
const cells = [];
let at = 0, firstEffects = [];
const cell = make => { const index = at++; if (index >= cells.length) cells.push(make()); return cells[index]; };
const React = {
 useState: initial => { const box = cell(() => ({ value: typeof initial === "function" ? initial() : initial })); return [box.value, next => { box.value = typeof next === "function" ? next(box.value) : next; }]; },
 useRef: initial => cell(() => ({ current: initial })),
 useCallback: fn => cell(() => fn),
 useEffect: run => { cell(() => { firstEffects.push(run); return {}; }); },
};
const load = file => {
 const loaded = { exports: {} };
 const code = ts.transpileModule(fs.readFileSync(path.resolve(file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 new Function("require", "module", "exports", code)(name => name === "react" ? React : load(path.join(path.dirname(file), name) + ".ts"), loaded, loaded.exports);
 return loaded.exports;
};

/** A player that, as Chromium does with a bad file, both refuses play() and sends an error event. */
let player;
let bad = new Set(), errorFirst = true;
const plays = [];
global.Audio = class {
 listeners = {}; currentTime = 0; error = null; source = "";
 get src() { return this.source; }
 set src(url) { this.source = url; this.error = null; }
 addEventListener(name, fn) { (this.listeners[name] ??= []).push(fn); }
 removeEventListener() {}
 emit(name) { for (const fn of this.listeners[name] ?? []) fn(); }
 removeAttribute() { this.source = ""; }
 pause() {}
 play() {
  const song = blobs.get(this.src);
  plays.push(song);
  if (!bad.has(song)) return Promise.resolve();
  this.error = { code: 4 };
  if (errorFirst) { this.emit("error"); return Promise.reject(new Error("NotSupportedError")); }
  // Late enough that the next song may already be loading.
  setImmediate(() => this.emit("error"));
  return Promise.reject(new Error("NotSupportedError"));
 }
};
const blobs = new Map();
let lastRead = "", missing = new Set();
URL.createObjectURL = () => { const url = `blob:${blobs.size}`; blobs.set(url, lastRead); return url; };
URL.revokeObjectURL = () => {};
global.localStorage = { getItem: () => null, setItem() {} };
global.window = { setInterval: () => 0, clearInterval() {}, electronLocalMusic: { read: async file => { if (missing.has(file)) throw new Error("ENOENT"); lastRead = file; return new Uint8Array(1); }, tags: async () => [], art: async () => null } };
console.warn = () => {};

const { useLocalMusic } = load("src/hooks/useLocalMusic.ts");
const render = () => { at = 0; const music = useLocalMusic(50); const effects = firstEffects; firstEffects = []; for (const run of effects) run(); player ??= cells.map(c => c.current).find(c => c instanceof Audio); return music; };
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const songs = ["a", "b", "c", "d", "e"].map(name => ({ name, path: name }));

(async () => {
 render(); // Its effects make the player.
 for (const order of [true, false]) {
  errorFirst = order;
  // One bad song: the next plays, once, and it is not gone back to.
  bad = new Set(["b"]); plays.length = 0;
  await render().playList(songs); await settle();
  await render().next(); await settle();
  assert.deepEqual(plays, ["a", "b", "c"]);
  let music = render();
  assert.equal(music.current.name, "c");
  assert.equal(music.playing, true);
  assert.equal(music.error, null);
  assert.deepEqual(music.queue.map(t => t.name), ["d", "e"]);
  await music.previous(); await settle();
  assert.equal(render().current.name, "a", "going back does not land on the bad song");

  // Three in a row: it stops and says so, and Next still carries on from there.
  bad = new Set(["a", "b", "c"]); plays.length = 0;
  await render().playList(songs); await settle();
  music = render();
  assert.deepEqual(plays, ["a", "b", "c"]);
  assert.equal(music.playing, false);
  assert.match(music.error, /last 3 songs/);
  await music.next(); await settle();
  music = render();
  assert.equal(music.current.name, "d");
  assert.equal(music.playing, true);
  assert.equal(music.error, null);

  // Bad songs with good ones between them never add up to a stop.
  bad = new Set(["a", "b", "d"]);
  await render().playList(songs); await settle();
  assert.equal(render().current.name, "c");
  await render().next(); await settle();
  assert.equal(render().current.name, "e");
 }

 // A file that is gone is skipped the same way; the last song has nothing after it.
 bad = new Set(); missing = new Set(["b", "e"]);
 await render().playList(songs, 1); await settle();
 assert.equal(render().current.name, "c");
 await render().playList(songs, 4); await settle();
 assert.equal(render().playing, false);
 assert.match(render().error, /Could not play e\./);

 // A file that breaks off part way through goes on to the next song too.
 await render().playList(songs, 2); await settle();
 player.error = { code: 3 }; player.emit("error"); await settle();
 assert.equal(render().current.name, "d");
 assert.equal(render().playing, true);
 // An error left over from a song already replaced changes nothing.
 player.emit("error"); await settle();
 assert.equal(render().current.name, "d");
 console.log("Skipping songs that cannot be played passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
