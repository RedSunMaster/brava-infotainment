import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/queueSplit.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { splitQueue, skipsTo, jumpMethod, stepToQueued } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const q = (...uris) => uris.map(uri => ({ uri }));
test("songs added from the car are the ones at the front", () => {
 assert.deepEqual(splitQueue(q("a", "b", "c", "a"), ["a", "b"]), { added: q("a", "b"), rest: q("c", "a") });
});
test("the same song further down the playlist is not counted", () => {
 assert.deepEqual(splitQueue(q("c", "a"), ["a"]), { added: [], rest: q("c", "a") });
 assert.deepEqual(splitQueue(q("a", "a"), ["a"]).added, q("a"));
});
test("skips to where the tapped song is now", () => {
 assert.equal(skipsTo(q("a", "b", "c"), "c", 2), 3);
 assert.equal(skipsTo(q("b", "c"), "c", 2), 2);
 assert.equal(skipsTo(q("a", "b", "a"), "a", 2), 3);
 assert.equal(skipsTo(q("a"), "z", 0), 0);
});
test("a song far down a playlist or album starts there instead of pressing next", () => {
 assert.equal(jumpMethod(2, 0, "spotify:playlist:x"), "skip");
 assert.equal(jumpMethod(12, 0, "spotify:playlist:x"), "context");
 assert.equal(jumpMethod(12, 0, "spotify:album:x"), "context");
 assert.equal(jumpMethod(12, 0, "spotify:user:me:collection"), "liked");
 assert.equal(jumpMethod(12, 0, "spotify:artist:x"), "skip");
 assert.equal(jumpMethod(12, 0, null), "skip");
 assert.equal(jumpMethod(5, 6, "spotify:playlist:x"), "skip");
});
// A fake Spotify player: a press moves on one song only some time later, as the real one does.
function player(uris, { lag = 1, dropEvery = 0 } = {}) {
 let now = 0, pending = 0, presses = 0;
 const ticks = [];
 return {
  read: async () => { ticks.forEach((t, i) => { if (--ticks[i] === 0) now++; }); return { now: { uri: uris[now] }, next: q(...uris.slice(now + 1)) }; },
  press: async () => { presses++; if (dropEvery && presses % dropEvery === 0) return; ticks.push(lag); },
  wait: async () => {},
  get now() { return uris[now]; },
  get presses() { return presses; },
 };
}
test("pressing next waits for each press, so it stops on the tapped song", async () => {
 const uris = Array.from({ length: 30 }, (_, i) => `s${i}`);
 const p = player(uris, { lag: 3 });
 await stepToQueued({ uri: "s20", shownAt: 19, read: p.read, press: p.press, wait: p.wait });
 assert.equal(p.now, "s20");
 assert.equal(p.presses, 20);
});
test("a press Spotify ignores stops the jump instead of running past the song", async () => {
 const uris = Array.from({ length: 10 }, (_, i) => `s${i}`);
 const p = player(uris, { dropEvery: 3 });
 await assert.rejects(stepToQueued({ uri: "s6", shownAt: 5, read: p.read, press: p.press, wait: p.wait, settleAttempts: 3 }), /did not respond/);
 assert.equal(p.now, "s2");
});
test("a song that has left the queue is reported", async () => {
 const p = player(["a", "b"]);
 await assert.rejects(stepToQueued({ uri: "z", shownAt: 0, read: p.read, press: p.press, wait: p.wait }), /no longer in the queue/);
});
