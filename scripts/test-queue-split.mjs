import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/queueSplit.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { splitQueue, skipsTo } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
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
