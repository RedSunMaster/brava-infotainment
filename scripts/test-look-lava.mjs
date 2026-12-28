// The lava map style: pictures that repeat without a seam, layers Mapbox accepts, the rim that flares up with speed, and the rock buggy.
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
const look = load("looks/lava"), pictures = load("looks/lavaPictures"), car = load("looks/lavaCar"), { streetData } = load("lib/streetData"), { carNow } = load("looks/lookData");
const spec = require("mapbox-gl/dist/style-spec/index.cjs"), THREE = require("three");
const made = pictures.lavaPictures();
const scene = (offline, period) => ({ offline, period, data: streetData(offline), dark: period === "night", picture: name => `brava-lava-${name}` });
const SCENES = [false, true].flatMap(offline => ["day", "dusk", "night"].map(period => scene(offline, period)));

/** The average difference between neighbouring pixels across a picture's edge, and inside it. */
function seams({ width, height, data }, sideways) {
	const at = (x, y) => (y * width + x) * 4, along = sideways ? height : width, last = (sideways ? width : height) - 1;
	const between = (a, b) => { let sum = 0; for (let i = 0; i < along; i++) { const p = sideways ? at(a, i) : at(i, a), q = sideways ? at(b, i) : at(i, b); for (let c = 0; c < 3; c++) sum += Math.abs(data[p + c] - data[q + c]); } return sum / along; };
	const inside = Array.from({ length: last }, (_, i) => between(i, i + 1));
	return { edge: between(last, 0), worst: Math.max(...inside) };
}
test("the patterns repeat without a seam", () => {
	for (const name of ["crust", "cold", "molten", "sea", "columns", "slabs"]) for (const night of ["", "-dark"]) for (const sideways of name === "slabs" ? [true] : [true, false]) {
		const { edge, worst } = seams(made[name + night].data, sideways);
		assert.ok(edge <= worst, `${name}${night}: ${edge.toFixed(1)} across the edge, at most ${worst.toFixed(1)} inside`);
	}
});

const brightness = ({ data }) => { let sum = 0; for (let i = 0; i < data.length; i += 4) sum += 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]; return sum / (data.length / 4); };
test("the road is the lightest stone, rivers are the brightest lava, and the night is dimmer", () => {
	const of = Object.fromEntries(Object.entries(made).map(([name, { data }]) => [name, brightness(data)]));
	for (const night of ["", "-dark"]) {
		assert.ok(of[`slabs${night}`] > 1.5 * of[`columns${night}`] && of[`slabs${night}`] > 2 * of[`crust${night}`], "the road stands out from the ground and the buildings");
		assert.ok(of[`cold${night}`] < 0.6 * of[`crust${night}`], "parks are blacker");
		assert.ok(of[`molten${night}`] > 1.5 * of[`sea${night}`] && of[`sea${night}`] > of[`crust${night}`]);
	}
	for (const name of ["crust", "cold", "molten", "sea", "slabs", "columns"]) assert.ok(of[`${name}-dark`] < 0.9 * of[name], name);
	for (const [name, { data }] of Object.entries(made)) { assert.equal(data.data.length, data.width * data.height * 4); assert.ok(data.data.every((value, i) => i % 4 !== 3 || value === 255), `${name} is solid`); }
});

test("Mapbox accepts every layer, day and night, online and offline", () => {
	for (const at of SCENES) {
		const list = look.layers(at);
		assert.equal(new Set(list.map(layer => layer.id)).size, list.length, "no two layers share a name");
		const sources = Object.fromEntries(["streets", "world"].map(id => [id, { type: "vector", tiles: ["https://x/{z}/{x}/{y}"] }]));
		const errors = spec.validate({ version: 8, glyphs: "https://x/{fontstack}/{range}.pbf", sources, layers: list });
		assert.deepEqual(errors.map(error => error.message), []);
		for (const { id, type, paint } of list) assert.ok(type === "symbol" ? paint["text-emissive-strength"] === 1 : paint[`${type}-emissive-strength`] === 1, `${id} keeps its own colours`);
		for (const [, name] of JSON.stringify(list).matchAll(/"brava-lava-([a-z-]+)"/g)) assert.ok(made[name], `there is a picture called ${name}`);
	}
});
test("day and night differ in paint only", () => {
	const shape = at => look.layers(at).map(({ paint: _, ...layer }) => layer);
	for (const offline of [false, true]) assert.deepEqual(shape(scene(offline, "day")), shape(scene(offline, "night")));
});
test("the ground and the roads have no hole between zooms", () => {
	for (const at of SCENES) {
		const list = look.layers(at), shown = (id, zoom) => list.filter(layer => layer.id === id || layer.id === `${id}-world`).some(layer => zoom >= (layer.minzoom ?? 0) && zoom < (layer.maxzoom ?? 24));
		for (let zoom = 0; zoom < 22; zoom += 0.1) {
			assert.ok(shown("crust", zoom) && shown("molten", zoom), `zoom ${zoom}`);
			if (zoom >= 6) assert.equal(shown("road", zoom) !== shown("road-far", zoom), true, `one kind of road at zoom ${zoom}`);
		}
	}
});

test("the rim flares up in steps, and does not flicker at the speed between two", () => {
	const { flareStep, FLARE_FROM } = look;
	assert.deepEqual([0, 5, 8, 13.9, 16.5, 24, 25, 40].map(speed => flareStep(speed, 0)), [0, 0, 1, 1, 2, 2, 3, 3]);
	FLARE_FROM.forEach((from, i) => {
		assert.equal(flareStep(from - 0.5, i + 1), i + 1, "a little slower keeps the step");
		assert.equal(flareStep(from - 0.5, i), i, "and does not bring it on");
		assert.equal(flareStep(from - 2, i + 1), i);
	});
	assert.equal(flareStep(0.6, 3), 0);
});
test("what changes while driving never makes Mapbox build the roads again", () => {
	for (const dark of [false, true]) for (const step of [0, 1, 2, 3]) {
		const paint = look.flarePaint(step, dark), list = look.layers(scene(false, dark ? "night" : "day"));
		assert.ok(!/"get"|"match"|"feature-state"|pattern|dasharray/.test(JSON.stringify(paint)), "the same for every road");
		for (const [id, values] of Object.entries(paint)) for (const key of Object.keys(values)) assert.ok(list.find(layer => layer.id === id).paint[`${key}-transition`].duration > 0, `${id} ${key} eases`);
	}
	const widest = step => look.flarePaint(step, false).glow["line-width"].at(-1);
	assert.ok(widest(0) < widest(1) && widest(1) < widest(2) && widest(2) < widest(3));
});
test("driving changes the map at most twice a second, and only when the step changes", t => {
	let now = 100_000;
	t.mock.method(performance, "now", () => now);
	const changes = [], map = { getLayer: () => ({}), setPaintProperty: (id, key) => changes.push([now, id, key]) };
	for (let i = 0; i < 240; i++) { now += 125; carNow.speedMs = 14 + 14 * Math.sin(i / 7); look.lava.live(map); }
	const times = [...new Set(changes.map(([at]) => at))];
	assert.ok(times.length > 6);
	times.slice(1).forEach((at, i) => assert.ok(at - times[i] >= 500));
	assert.ok(changes.every(([, id]) => id === "brava-lava-rim" || id === "brava-lava-glow"));
	carNow.speedMs = 14;
	for (let i = 0; i < 16; i++) { now += 125; look.lava.live(map); }
	changes.length = 0;
	for (let i = 0; i < 80; i++) { now += 125; carNow.speedMs = 14 + Math.sin(i); look.lava.live(map); }
	assert.equal(changes.length, 0, "nothing at a steady speed");
	carNow.speedMs = 0;
});

/** The box round everything that shows, drops of light and flames too. */
function drawn(group) {
	const box = new THREE.Box3(), corner = new THREE.Vector3(), matrix = new THREE.Matrix4();
	const walk = item => {
		if (!item.visible) return;
		if (item.isMesh) {
			item.geometry.computeBoundingBox();
			const at = item.geometry.getAttribute("position");
			for (let n = 0; n < (item.isInstancedMesh ? item.count : 1); n++) {
				if (item.isInstancedMesh) item.getMatrixAt(n, matrix); else matrix.identity();
				for (let i = 0; i < at.count; i++) box.expandByPoint(corner.fromBufferAttribute(at, i).applyMatrix4(matrix).applyMatrix4(item.matrixWorld));
			}
		}
		item.children.forEach(walk);
	};
	group.visible = true;
	group.updateMatrixWorld(true);
	group.children.forEach(walk);
	return box;
}
test("the buggy stays inside the box its canvas is cut to, whatever it does", () => {
	const buggy = car.createLavaCar(), room = buggy.bounds.clone().expandByScalar(0.05);
	const ways = [[0, 0, 0], [13, 0, 0], [6, 2.4, 0], [30, 2.4, 0], [14, -6, 0], [10, 0, 40], [10, 1, -40], [0, 0, 0]];
	for (const [speed, accel, turn] of ways) for (let i = 0; i < 60; i++) {
		buggy.update(1 / 30, speed, { accel, turn, onScreen: 0 });
		if (i % 6) continue;
		const box = drawn(buggy.group);
		assert.ok(room.containsBox(box), `speed ${speed}, speeding up by ${accel}: ${JSON.stringify(box)}`);
	}
	const size = buggy.bounds.getSize(new THREE.Vector3());
	assert.ok(size.x < 12 && size.z < 15 && size.y < 7);
	buggy.dispose();
});
test("flames only when speeding up, wheels turn only when moving, embers always", () => {
	assert.equal(car.flameFor(0, 14), 0);
	assert.equal(car.flameFor(-3, 14), 0);
	assert.equal(car.flameFor(3, 0), 0);
	assert.equal(car.flameFor(3, 5), 1);
	assert.equal(car.wheelSpin(0), 0);
	// Nine blocks of tread look the same again every 40 degrees: turn more than half of that between two frames and the wheel seems to run backwards.
	assert.ok(car.wheelSpin(40) / 30 < Math.PI / 9);
	const buggy = car.createLavaCar(), embers = buggy.group.children.find(item => item.isInstancedMesh), before = embers.instanceMatrix.array.slice();
	buggy.update(0.1, 0, { accel: 0, turn: 0, onScreen: 0 });
	const after = embers.instanceMatrix.array.slice();
	buggy.update(0.1, 0, { accel: 0, turn: 0, onScreen: 0 });
	assert.notDeepEqual(before, after);
	assert.notDeepEqual(after, embers.instanceMatrix.array, "they drift while parked");
	buggy.dispose();
});
