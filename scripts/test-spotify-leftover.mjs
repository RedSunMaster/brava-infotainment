import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/spotifyLeftover.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { isLeftover, pastPlayerIds, rememberPlayerId } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const store = new Map();
globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };

test("a report about an earlier run's player is left over", () => {
	rememberPlayerId("before-power-off");
	assert.equal(isLeftover("before-power-off", null, pastPlayerIds()), true);
	assert.equal(isLeftover("before-power-off", "new", pastPlayerIds()), true);
	assert.equal(isLeftover("new", "new", []), true);
});
test("a phone or another player is not", () => {
	assert.equal(isLeftover("phone", "new", pastPlayerIds()), false);
	assert.equal(isLeftover(null, null, pastPlayerIds()), false);
});
test("only the latest ids are kept, without repeats", () => {
	for (let i = 0; i < 30; i++) rememberPlayerId(`id${i}`);
	rememberPlayerId("id29");
	assert.equal(pastPlayerIds().length, 20);
	assert.equal(pastPlayerIds().filter(id => id === "id29").length, 1);
});
