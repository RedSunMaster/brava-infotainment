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

test("front-back wiring constrains x to 0 and uses constant-power fader", () => {
	assert.deepEqual(constrainPosition("front-back", 0.8, 0.6), { x: 0, y: 0.6 });
	// Balanced: ~71% / ~71% (pos^2 + neg^2 = 1)
	const balanced = channelMix(80, { wiring: "front-back", x: 0, y: 0 });
	assert.deepEqual(balanced.levels, [57, 57]);
	assert.deepEqual(balanced.labels, [
		{ name: "Front (L)", percent: 71 },
		{ name: "Rear (R)", percent: 71 },
	]);
	// Front 60%: ~95% / ~31%
	const front = channelMix(80, { wiring: "front-back", x: 0.5, y: 0.6 });
	assert.deepEqual(front.levels, [76, 25]);
	assert.deepEqual(front.labels, [
		{ name: "Front (L)", percent: 95 },
		{ name: "Rear (R)", percent: 31 },
	]);
	const rear = channelMix(80, { wiring: "front-back", x: 0, y: -1 });
	assert.deepEqual(rear.levels, [0, 80]);
});

test("stereo wiring constrains y to 0 and balances left vs right with constant power", () => {
	assert.deepEqual(constrainPosition("stereo", -0.5, 0.9), { x: -0.5, y: 0 });
	const left = channelMix(80, { wiring: "stereo", x: -0.5, y: 0 });
	assert.deepEqual(left.levels, [74, 31]);
	assert.deepEqual(left.labels, [
		{ name: "Left", percent: 92 },
		{ name: "Right", percent: 38 },
	]);
});

test("quad wiring computes independent FL, FR, RL, RR levels with constant power", () => {
	// Driver (front-right in NZ): x = +0.5, y = +0.5 -> front=0.924, rear=0.383, left=0.383, right=0.924
	const driver = channelMix(80, { wiring: "quad", x: 0.5, y: 0.5 });
	assert.deepEqual(driver.levels, [28, 68, 12, 28]);
	assert.deepEqual(
		driver.labels.map((l) => [l.name, l.percent]),
		[
			["FL", 35],
			["FR", 85],
			["RL", 15],
			["RR", 35],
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
