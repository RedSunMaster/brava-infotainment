import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

async function dataUrl(name) {
	const source = await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
	let compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
	for (const match of compiled.matchAll(/from "\.\/(\w+)"/g)) compiled = compiled.replace(match[0], `from "${await dataUrl(match[1])}"`);
	return `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
}
const { parseLastPosition, positionToSave, usableFix } = await import(await dataUrl("lastPosition"));

const metre = 1 / 111_195;
const fix = (north, speed = 14) => ({ mode: 3, lat: -43.5 + north * metre, lon: 172.6, speed, err: 4 });

test("a whole drive is saved every few seconds, and the place it parks at is kept", () => {
	let saved = null, writes = 0, north = 0;
	const report = (speed, second) => {
		const next = positionToSave(saved, fix(north, speed), 90, second * 1000);
		if (next) { saved = next; writes++; }
	};
	for (let second = 0; second < 60; second++) { report(14, second); north += 14; }
	assert.ok(writes >= 11 && writes <= 13, `${writes} writes in a minute`);
	north += 8; // Pulls up a little further on, and stands there.
	for (let second = 60; second < 70; second++) report(0, second);
	assert.ok(Math.abs((saved.lat + 43.5) / metre - north) < 5, "within a car length of where it stopped");
	const parked = writes;
	for (let second = 70; second < 3600; second++) { const at = north; north += Math.sin(second) * 3; report(0, second); north = at; }
	assert.ok(writes - parked <= 1, "GPS wander while parked is not written");
});

test("reports that are not a real position are never saved", () => {
	for (const bad of [{ mode: 1 }, { lat: null }, { lon: NaN }, { err: 400 }, { speed: 90 }]) {
		assert.equal(usableFix({ ...fix(0), ...bad }), false);
		assert.equal(positionToSave(null, { ...fix(0), ...bad }, 0, 0), null);
	}
	assert.ok(usableFix({ ...fix(0), err: null }));
});

test("a clock put back does not stop the position being saved", () => {
	const saved = positionToSave(null, fix(0), 0, 9_000_000);
	assert.ok(positionToSave(saved, fix(100), 0, 1000));
});

test("a missing or damaged file is no position", () => {
	const good = { lng: 172.6, lat: -43.5, heading: 90, time: 1 };
	assert.deepEqual(parseLastPosition(JSON.stringify(good)), good);
	for (const raw of [null, "", "{", "null", "[]", JSON.stringify({ ...good, lat: null }), JSON.stringify({ ...good, lat: 143 })]) assert.equal(parseLastPosition(raw), null);
});
