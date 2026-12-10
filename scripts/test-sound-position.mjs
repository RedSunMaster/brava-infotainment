import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const load = async (name) => {
	const source = await readFile(new URL(`../src/${name}.ts`, import.meta.url), "utf8");
	const compiled = ts.transpileModule(source, {
		compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 },
	}).outputText;
	return import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
};

const {
	channelMix,
	constrainPosition,
	createSoundPosition,
	createToneEq,
	describePosition,
	formatDb,
	isFlatEq,
	presetsForWiring,
	EQ_KEY,
	WIRING_KEY,
	POSITION_KEY,
} = await load("lib/soundPosition");

const memory = (data = {}) => ({
	data,
	getItem(k) {
		return k in data ? data[k] : null;
	},
	setItem(k, v) {
		data[k] = String(v);
	},
});

test("front-back wiring constrains x to 0 and fades front (L) vs rear (R)", () => {
	assert.deepEqual(constrainPosition("front-back", 0.8, 0.6), { x: 0, y: 0.6 });
	const front = channelMix(80, { wiring: "front-back", x: 0.5, y: 0.6 });
	assert.deepEqual(front.levels, [80, 32]);
	assert.deepEqual(front.labels, [
		{ name: "Front (L)", percent: 100 },
		{ name: "Rear (R)", percent: 40 },
	]);
	const rear = channelMix(80, { wiring: "front-back", x: 0, y: -1 });
	assert.deepEqual(rear.levels, [0, 80]);
});

test("stereo wiring constrains y to 0 and balances left vs right", () => {
	assert.deepEqual(constrainPosition("stereo", -0.5, 0.9), { x: -0.5, y: 0 });
	const left = channelMix(80, { wiring: "stereo", x: -0.5, y: 0 });
	assert.deepEqual(left.levels, [80, 40]);
	assert.deepEqual(left.labels, [
		{ name: "Left", percent: 100 },
		{ name: "Right", percent: 50 },
	]);
});

test("quad wiring computes independent FL, FR, RL, RR levels", () => {
	// Driver (front-right in NZ): x = +0.5, y = +0.5
	const driver = channelMix(80, { wiring: "quad", x: 0.5, y: 0.5 });
	// front=1, rear=0.5, left=0.5, right=1 -> FL=0.5, FR=1, RL=0.25, RR=0.5
	assert.deepEqual(driver.levels, [40, 80, 20, 40]);
	assert.deepEqual(
		driver.labels.map((l) => [l.name, l.percent]),
		[
			["FL", 50],
			["FR", 100],
			["RL", 25],
			["RR", 50],
		],
	);
});

test("tiny offsets near center snap to exact 0", () => {
	assert.deepEqual(constrainPosition("quad", 0.02, -0.03), { x: 0, y: 0 });
	assert.equal(describePosition({ wiring: "quad", x: 0.02, y: -0.02 }), "Balanced");
});

test("store persists wiring and position and constrains on wiring change", () => {
	const store = memory();
	const a = createSoundPosition(store);
	a.setWiring("quad");
	a.setPosition(0.5, 0.7);
	assert.equal(store.data[WIRING_KEY], "quad");
	assert.deepEqual(JSON.parse(store.data[POSITION_KEY]), { x: 0.5, y: 0.7 });

	// Switching to front-back collapses x to 0 while keeping y.
	a.setWiring("front-back");
	assert.deepEqual(a.get(), { wiring: "front-back", x: 0, y: 0.7 });

	// Reload from storage matches.
	const b = createSoundPosition(store);
	assert.deepEqual(b.get(), { wiring: "front-back", x: 0, y: 0.7 });
	b.reset();
	assert.deepEqual(b.get(), { wiring: "front-back", x: 0, y: 0 });
});

test("presets and descriptions match each wiring mode", () => {
	assert.equal(presetsForWiring("front-back").length, 3);
	assert.equal(presetsForWiring("stereo").length, 3);
	assert.equal(presetsForWiring("quad").length, 4);
	assert.equal(describePosition({ wiring: "front-back", x: 0, y: 0.65 }), "Front 65%");
	assert.equal(describePosition({ wiring: "quad", x: 0.55, y: 0.55 }), "Front 55% · Right 55%");
});

test("tone EQ clamps, persists, formats and resets cleanly", () => {
	const store = memory();
	const eq = createToneEq(store);
	assert.equal(isFlatEq(eq.get()), true);
	eq.setBand("bass", -20);
	eq.setBand("treble", 12);
	assert.deepEqual(eq.get(), { bass: -12, mid: 0, treble: 6 });
	assert.equal(isFlatEq(eq.get()), false);
	assert.equal(formatDb(-6), "-6 dB");
	assert.equal(formatDb(3), "+3 dB");
	assert.deepEqual(JSON.parse(store.data[EQ_KEY]), { bass: -12, mid: 0, treble: 6 });
	assert.deepEqual(createToneEq(store).get(), { bass: -12, mid: 0, treble: 6 });
	eq.reset();
	assert.equal(isFlatEq(eq.get()), true);
});
