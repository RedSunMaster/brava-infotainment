import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/speedSignsFeed.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
const { createSpeedSignsFeed } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const reading = (speed, limit = { kind: "limit", speed: 50, unit: "km/h" }, extra = {}) => ({ state: { speed, unit: "km/h", limit, over: speed > 50 }, estimated: false, simulated: false, ...extra });

test("subscribers hear a new reading and can read it back", () => {
	const feed = createSpeedSignsFeed();
	let calls = 0;
	feed.subscribe(() => calls++);
	assert.equal(feed.get(), null);
	feed.publish(reading(42));
	assert.equal(calls, 1);
	assert.equal(feed.get().state.speed, 42);
});
test("the same reading again does not wake the signs", () => {
	const feed = createSpeedSignsFeed();
	let calls = 0;
	feed.subscribe(() => calls++);
	feed.publish(reading(42));
	feed.publish(reading(42));
	assert.equal(calls, 1);
});
test("a change in speed, limit or source does wake them", () => {
	const feed = createSpeedSignsFeed();
	let calls = 0;
	feed.subscribe(() => calls++);
	feed.publish(reading(42));
	feed.publish(reading(43));
	feed.publish(reading(43, { kind: "limit", speed: 60, unit: "km/h" }));
	feed.publish(reading(43, { kind: "limit", speed: 60, unit: "km/h" }, { estimated: true }));
	feed.publish(reading(43, null, { estimated: true }));
	assert.equal(calls, 5);
});
test("unsubscribing stops updates", () => {
	const feed = createSpeedSignsFeed();
	let calls = 0;
	const off = feed.subscribe(() => calls++);
	off();
	feed.publish(reading(42));
	assert.equal(calls, 0);
});
