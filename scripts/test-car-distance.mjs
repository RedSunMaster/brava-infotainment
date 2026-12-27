import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/carDistance.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
const { CAR_DISTANCE_KEY, carDistance, countTrips } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

const store = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }; };
const trips = (...km) => km.map(value => ({ distanceM: value * 1000 }));

test("the total starts from the trips already saved, then counts each new one once", () => {
	const s = store();
	countTrips(s, "a", trips(5), [], trips(5));
	assert.equal(s.getItem(CAR_DISTANCE_KEY), null, "nothing until every driver's trips have been added up");
	assert.equal(carDistance(s, { a: 100_000, b: 50_000 }), 150_000);
	countTrips(s, "a", trips(100), trips(7), trips(100, 7));
	// Reading the same files again adds nothing.
	assert.equal(carDistance(s, { a: 107_000, b: 50_000 }), 157_000);
	assert.equal(carDistance(s, { a: 107_000, b: 50_000 }), 157_000);
	// A new driver's trips count from the first.
	countTrips(s, "c", [], trips(3), trips(3));
	assert.equal(carDistance(s, { a: 107_000, b: 50_000, c: 3000 }), 160_000);
});

test("dropping old trips, clearing a history and removing a driver never take anything off", () => {
	const s = store();
	carDistance(s, { a: 30_000, b: 50_000 });
	// Full: each new trip drops the oldest.
	countTrips(s, "a", trips(10, 10, 10), trips(12), trips(10, 10, 12));
	assert.equal(carDistance(s, { a: 32_000, b: 50_000 }), 92_000);
	// Cleared, then driven again.
	assert.equal(carDistance(s, { a: 0, b: 50_000 }), 92_000);
	countTrips(s, "a", [], trips(4), trips(4));
	assert.equal(carDistance(s, { a: 4000, b: 50_000 }), 96_000);
	// The other driver removed.
	assert.equal(carDistance(s, { a: 4000 }), 96_000);
	countTrips(s, "a", trips(4), trips(2), trips(4, 2));
	assert.equal(carDistance(s, { a: 6000 }), 98_000);
});

test("a power cut between a trip and the total being saved neither loses nor doubles it", () => {
	const s = store();
	carDistance(s, { a: 20_000 });
	const before = s.getItem(CAR_DISTANCE_KEY);
	countTrips(s, "a", trips(20), trips(6), trips(20, 6));
	// The trip was saved, the total was not.
	s.setItem(CAR_DISTANCE_KEY, before);
	countTrips(s, "a", trips(20, 6), [], trips(20, 6));
	assert.equal(carDistance(s, { a: 26_000 }), 26_000);
	// The total was saved, the trip was not: it is filed from its last checkpoint at the next start.
	countTrips(s, "a", trips(20, 6), trips(9), trips(20, 6, 9));
	countTrips(s, "a", trips(20, 6, 9), [], trips(20, 6, 9));
	assert.equal(carDistance(s, { a: 35_000 }), 35_000);
});

test("a damaged total starts again from the saved trips", () => {
	const s = store();
	s.setItem(CAR_DISTANCE_KEY, "{oops");
	assert.equal(carDistance(s, { a: 1000 }), 1000);
	s.setItem(CAR_DISTANCE_KEY, JSON.stringify({ totalM: null, counted: {} }));
	assert.equal(carDistance(s, { a: 2000 }), 2000);
});

test("the driver is told in one line when a save was damaged, and only then", async () => {
	const text = ts.transpileModule(await readFile(new URL("../src/lib/loadNotice.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
	const { loadNotice } = await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);
	assert.equal(loadNotice("trip history", { status: "ok" }), null);
	assert.equal(loadNotice("trip history", { status: "missing" }), null);
	assert.match(loadNotice("trip history", { status: "ok", recovered: true }), /trip history was damaged, so the copy before it was brought back/);
	assert.match(loadNotice("trip history", { status: "missing", damaged: true }), /started again/);
});
