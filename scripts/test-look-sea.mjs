// The deep sea map style: its patterns join up, its layers are sound day and night on both maps, and its submarine behaves.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const src = join(dirname(fileURLToPath(import.meta.url)), "../src"), require = createRequire(import.meta.url);
const loaded = new Map();
function load(name) {
	if (loaded.has(name)) return loaded.get(name).exports;
	const module = { exports: {} };
	loaded.set(name, module);
	const js = ts.transpileModule(readFileSync(join(src, `${name}.ts`), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
	new Function("require", "module", "exports", js)(id => id.startsWith(".") ? load(join(dirname(name), id).replaceAll("\\", "/")) : require(id), module, module.exports);
	return module.exports;
}
const reef = load("looks/seaReef"), { seaLayers, byRoad } = load("looks/sea"), { streetData } = load("lib/streetData"), car = load("looks/seaCar"), { seaInfo } = load("looks/seaInfo");
const spec = require("mapbox-gl/dist/style-spec/index.cjs"), THREE = require("three");

const sheets = Object.fromEntries(Object.entries(reef.SHEETS).map(([name, draw]) => [name, draw()]));
const sceneOf = (offline, dark) => ({ offline, dark, period: dark ? "night" : "day", data: streetData(offline), picture: name => `sea-${name}` });
const SCENES = [[false, false], [false, true], [true, false], [true, true]].map(([offline, dark]) => sceneOf(offline, dark));

test("patterns repeat with no seam: the step over the join is no bigger than steps inside", () => {
	for (const [name, { width, height, data }] of Object.entries(sheets)) {
		assert.equal(data.length, width * height * 4, name);
		if (name === "colony") continue;
		const step = (ax, ay, bx, by) => { let sum = 0; for (let c = 0; c < 4; c++) sum += Math.abs(data[(ay * width + ax) * 4 + c] - data[(by * width + bx) * 4 + c]); return sum; };
		const across = x => { let sum = 0; for (let y = 0; y < height; y++) sum += step(x, y, (x + 1) % width, y); return sum / height; };
		const down = y => { let sum = 0; for (let x = 0; x < width; x++) sum += step(x, y, x, (y + 1) % height); return sum / width; };
		const inside = (count, of) => Math.max(...Array.from({ length: count - 1 }, (_, i) => of(i)));
		assert.ok(across(width - 1) <= inside(width, across) * 1.05, `${name}, left to right`);
		// A current only repeats along the road.
		if (!name.startsWith("flow")) assert.ok(down(height - 1) <= inside(height, down) * 1.05, `${name}, top to bottom`);
	}
});

test("a pattern is a whole part of a tile, the floor and rocks hide what is under them, and coral does not", () => {
	const least = ({ data }) => data.reduce((low, value, i) => i % 4 === 3 ? Math.min(low, value) : low, 255);
	for (const name of ["floor", "garden", "thicket", "reef", "town", "rock", "rock-dark"]) assert.equal(512 % (sheets[name].width / reef.SHEET_RATIO), 0, name);
	for (const name of ["floor", "rock", "rock-dark"]) assert.equal(least(sheets[name]), 255, name);
	for (const name of ["garden", "thicket", "reef", "town"]) assert.ok(least(sheets[name]) < 90, name);
	const light = ({ data }) => data.reduce((sum, value, i) => i % 4 < 3 ? sum + value : sum, 0);
	assert.ok(light(sheets["rock-dark"]) < light(sheets.rock) * 0.75);
});

test("a dot over the edge comes in at the other side, and plants keep clear of each other over it too", () => {
	const { data } = reef.drawSheet(32, [{ x: 0, y: 16, r: 3, colour: [255, 255, 255] }], () => [[0, 0, 0], 0]);
	assert.equal(data[(16 * 32 + 1) * 4 + 3], 255);
	assert.equal(data[(16 * 32 + 30) * 4 + 3], 255);
	assert.equal(data[(16 * 32 + 16) * 4 + 3], 0);
	const middles = [];
	reef.reef(1, [{ grow: (x, y, r) => { middles.push({ x, y, r }); return []; }, size: 10, colours: [["#ffffff", "#ffffff"]], many: 20 }], 128);
	assert.ok(middles.length > 10);
	const across = (a, b) => Math.min(Math.abs(a - b), 128 - Math.abs(a - b));
	middles.forEach((a, i) => middles.slice(i + 1).forEach(b => assert.ok(Math.hypot(across(a.x, b.x), across(a.y, b.y)) >= a.r + b.r)));
});

test("the layers are valid on both maps, day and night, and stay lit by their own colours", () => {
	for (const scene of SCENES) {
		const layers = seaLayers(scene), style = { version: 8, sprite: "mapbox://sprites/a/b", sources: { streets: { type: "vector", url: "a://b" }, world: { type: "vector", url: "a://b" } }, layers };
		assert.deepEqual(spec.validate(style).map(problem => problem.message), []);
		assert.equal(new Set(layers.map(layer => layer.id)).size, layers.length);
		assert.equal(layers[0].type, "background");
		for (const layer of layers) assert.equal(layer.paint[`${layer.type === "symbol" ? "icon" : layer.type}-emissive-strength`], 1, layer.id);
		// Every picture asked for is one that is made.
		for (const [, name] of JSON.stringify(layers).matchAll(/"sea-([a-z-]+)"/g)) assert.ok(name in sheets, name);
	}
});

test("day and night differ in paint only, and no more is drawn at once than the car can take", () => {
	for (const offline of [false, true]) {
		const bare = dark => seaLayers(sceneOf(offline, dark)).map(({ paint, ...rest }) => ({ ...rest, paint: Object.keys(paint) }));
		assert.deepEqual(bare(true), bare(false));
		for (let zoom = 0; zoom < 20; zoom += 0.25) assert.ok(seaLayers(sceneOf(offline, false)).filter(l => zoom >= (l.minzoom ?? 0) && zoom < (l.maxzoom ?? 24)).length <= 13, `zoom ${zoom}`);
	}
});

test("water is there at every zoom with no hole", () => {
	for (const scene of SCENES) for (let zoom = 0; zoom < 20; zoom += 0.25) assert.ok(seaLayers(scene).some(l => l.id.startsWith("water") && zoom >= (l.minzoom ?? 0) && zoom < (l.maxzoom ?? 24)), `zoom ${zoom}`);
});

const brightness = hex => [1, 3, 5].reduce((sum, i, c) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.2126, 0.7152, 0.0722][c], 0);
test("bigger roads are brighter, by day and in the dark, and all are dimmer at night", () => {
	const shades = dark => { const { "line-color": colour } = seaLayers(sceneOf(false, dark)).find(l => l.id === "current").paint; return ["motorway", "primary", "tertiary", "street", "service"].map(kind => {
		const { value } = spec.expression.createExpression(colour);
		return brightness(value.evaluate({ zoom: 16 }, { type: 2, properties: { class: kind } }));
	}); };
	const day = shades(false), night = shades(true);
	for (const list of [day, night]) assert.deepEqual([...list].sort((a, b) => b - a), list);
	day.forEach((shade, i) => assert.ok(night[i] < shade));
	assert.equal(byRoad(streetData(false), 1, 2, 3, 4, 5).at(-1), 4);
});

test("the route is no traffic colour: amber and red mean slow and stopped", () => {
	const hue = hex => new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.LinearSRGBColorSpace).h * 360;
	for (const route of seaInfo.route) for (const other of ["#f59e0b", "#ef4444", "#26aab0"]) { const apart = Math.abs(hue(route) - hue(other)); assert.ok(Math.min(apart, 360 - apart) > 60, `${route} ${other}`); }
});

test("bubbles are left behind, curve away in a bend, and never pass the drawn area", () => {
	const drive = (speed, turn, seconds = 20) => { const bubbles = new car.Bubbles(reef.dice(1)); let most = 0, furthest = 0; for (let i = 0; i < seconds * 30; i++) { bubbles.step(1 / 30, speed, turn); most = Math.max(most, bubbles.all.length); for (const b of bubbles.all) furthest = Math.min(furthest, b.z - b.r * 1.2); } return { bubbles, most, furthest }; };
	const middle = all => all.reduce((sum, b) => sum + b.x, 0) / all.length;
	const straight = drive(13, 0);
	assert.ok(straight.most > 5 && straight.most <= 22);
	assert.ok(straight.bubbles.all.every(b => b.z < 0));
	// To the right is the model's -X, and what is behind a car turning right is on its right.
	assert.ok(middle(drive(8, 25).bubbles.all) < -0.4);
	assert.ok(middle(drive(8, -25).bubbles.all) > 0.4);
	for (const speed of [0, 5, 13, 30, 60]) for (const turn of [0, 40]) assert.ok(drive(speed, turn).furthest > car.WAKE_TO, `${speed} m/s`);
	assert.ok(drive(0, 0).most <= 3, "one now and then while parked");
});

test("the submarine stays inside its bounds however it moves, faces forward, and leaves nothing behind", () => {
	const model = car.createSubmarine(), box = new THREE.Box3();
	const solid = () => { box.makeEmpty(); model.group.updateMatrixWorld(true); model.group.traverse(o => { if (o instanceof THREE.Mesh) box.expandByObject(o, true); }); return box; };
	for (const [speed, motion] of [[0, { accel: 0, turn: 0 }], [13, { accel: 2.5, turn: 40 }], [30, { accel: -9, turn: -90 }], [8, { accel: -4, turn: 90 }]]) {
		for (let i = 0; i < 90; i++) model.update(1 / 30, speed, { ...motion, onScreen: 0 });
		const { min, max } = solid();
		// The end of the light, turned into the bend, is dark by then: a little over is nothing drawn.
		assert.ok(min.y > -0.05 && max.y < model.bounds.max.y, `height ${min.y} to ${max.y}`);
		assert.ok(min.x > model.bounds.min.x - 3.4 && max.x < model.bounds.max.x + 3.4 && min.z > model.bounds.min.z && max.z < model.bounds.max.z + 1.5);
	}
	let made = 0, freed = 0;
	model.group.traverse(o => { if (o.geometry) for (const thing of [o.geometry, o.material]) { made++; let gone = false; thing.addEventListener("dispose", () => { if (!gone) { gone = true; freed++; } }); } });
	model.dispose();
	assert.equal(freed, made);
	assert.ok(car.BEAM.to < 24);
});
