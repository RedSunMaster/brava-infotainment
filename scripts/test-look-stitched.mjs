// The Stitched map style: cloth that repeats without a join, layers that are right by day and night on both maps, and the needle.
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
const fabric = load("looks/stitchedFabric"), { stitched } = load("looks/stitched"), car = load("looks/stitchedCar");
const spec = require("mapbox-gl/dist/style-spec/index.cjs");
const WEAVES = ["felt", "denim", "linen", "corduroy", "gingham", "satin"];

test("every weave starts over at the picture's edge, and is only a little lighter or darker", () => {
	for (const name of WEAVES) for (const size of [64, 128, 192, 256, 512]) for (let i = 0; i < 40; i++) {
		const x = (i * 37) % size, y = (i * 53) % size, here = fabric[name](x, y, size);
		assert.ok(Math.abs(here - fabric[name](x + size, y, size)) < 1e-9 && Math.abs(here - fabric[name](x, y + size, size)) < 1e-9, `${name} ${size}`);
		assert.ok(Math.abs(here) < 0.35, `${name} ${here}`);
	}
	for (const print of [fabric.trees("#ffffff"), fabric.dots("#ffffff")]) for (let i = 0; i < 128; i++) assert.deepEqual(print(i, 7), print(i + 128, 7 + 128));
});

test("a quilt's cloths go evenly into it, so it repeats without a join", () => {
	for (const cell of [32, 64]) {
		const { width, height, data } = fabric.quilt(["#808080", "#909090"], "#ffffff", cell).data;
		assert.equal(width % 128, 0);
		assert.equal(data.length, width * height * 4);
		for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 255);
	}
});

test("the quilt has no holes, and no two patches of the same cloth side by side", () => {
	const { patches, of } = fabric.quiltPlan(7), n = fabric.CELLS;
	assert.equal(patches.reduce((sum, { wide, high }) => sum + wide * high, 0), n * n);
	let same = 0;
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (const beside of [y * n + ((x + 1) % n), ((y + 1) % n) * n + x]) {
		const a = of[y * n + x];
		assert.ok(a >= 0);
		if (a !== of[beside] && patches[a].cloth === patches[of[beside]].cloth) same++;
	}
	assert.equal(same, 0);
});

test("the thread has road showing between its stitches, and lines up with itself", () => {
	const wide = 64 + fabric.THREAD_GAP, { data } = fabric.thread("#f01a7d", 64).data, high = fabric.THREAD_HIGH, alpha = (x, y) => data[(y * wide + x) * 4 + 3], middle = high / 2 - 1;
	assert.equal(data.length, wide * high * 4);
	assert.equal(alpha(wide / 2, middle), 255);
	assert.ok(alpha(0, middle) < 160 && alpha(wide - 1, middle) < 160, "a gap at either end");
	assert.ok(alpha(0, 0) < 20 && alpha(wide / 2, 0) < 40, "clear beside it");
	for (let y = 0; y < high; y++) assert.ok(Math.abs(alpha(0, y) - alpha(wide - 1, y)) < 40, `row ${y}`);
	// Pink in the middle.
	const [r, g] = data.slice((middle * wide + wide / 2) * 4);
	assert.ok(r > g * 2);
});

/** A map that only remembers what was put on it. */
function fakeMap() {
	const layers = [], sources = {}, images = {}, config = {};
	return {
		layers, sources, images,
		getStyle: () => ({ layers, sources }), getLayer: id => layers.find(layer => layer.id === id), getSource: id => sources[id], hasImage: id => id in images,
		addSource: (id, source) => { sources[id] = source; }, addImage: (id, image) => { images[id] = image; },
		addLayer: (layer, below) => { const at = layers.findIndex(({ id }) => id === below); layers.splice(at < 0 ? layers.length : at, 0, { ...layer }); },
		removeLayer: id => { layers.splice(layers.findIndex(layer => layer.id === id), 1); }, removeSource: id => { delete sources[id]; }, removeImage: id => { delete images[id]; },
		setPaintProperty: (id, key, value) => { const layer = layers.find(each => each.id === id); layer.paint = { ...layer.paint, [key]: value }; },
		setConfigProperty: (_import, key, value) => { config[key] = value; }, getConfigProperty: (_import, key) => config[key] ?? null,
	};
}
/** The pictures a paint value names. */
const named = value => typeof value === "string" ? (value.startsWith("brava-stitched-") ? [value] : []) : Array.isArray(value) ? value.flatMap(named) : [];

test("by day and night, on either map: layers the map accepts, with every picture they name, and all of it goes again", () => {
	for (const offline of [false, true]) {
		const map = fakeMap();
		for (const period of ["day", "night", "day"]) {
			stitched.apply(map, { offline, period });
			assert.ok(stitched.isOn(map));
			const errors = spec.validate({ version: 8, sources: map.sources, layers: map.layers.map(({ slot: _slot, ...layer }) => layer) }).filter(({ message }) => !/glyphs/.test(message));
			assert.deepEqual(errors.map(({ message }) => message), []);
			assert.equal(map.layers[0].type, "background");
			for (const layer of map.layers) {
				for (const value of Object.values(layer.paint)) for (const picture of named(value)) { assert.ok(map.images[picture], picture); assert.equal(picture.endsWith("-night"), period === "night", picture); }
				assert.equal(layer.paint[`${layer.type}-emissive-strength`], 1, layer.id);
			}
			// The same thread on both pieces of the trail.
			const [trail, end] = ["trail", "trail-end"].map(id => map.getLayer(`brava-stitched-${id}`).paint);
			assert.deepEqual(trail, end);
		}
		stitched.remove(map);
		assert.deepEqual([map.layers.length, Object.keys(map.sources).length, Object.keys(map.images).length], [0, 0, 0]);
	}
});

test("not many layers are drawn at once, and water is there from the globe to the street", () => {
	for (const offline of [false, true]) {
		const map = fakeMap();
		stitched.apply(map, { offline, period: "day" });
		for (let zoom = 0.5; zoom < 20; zoom += 0.5) {
			const drawn = map.layers.filter(({ minzoom = 0, maxzoom = 24 }) => zoom >= minzoom && zoom < maxzoom);
			assert.ok(drawn.length <= 16, `${drawn.length} at ${zoom}`);
			assert.ok(drawn.some(({ id, type }) => type === "fill" && id.includes("water")), `water at ${zoom}, offline ${offline}`);
		}
	}
});

test("a road never gets narrower as the map comes closer, and the main roads are the widest", () => {
	const map = fakeMap();
	stitched.apply(map, { offline: false, period: "day" });
	const width = map.getLayer("brava-stitched-tapes").paint["line-width"];
	const { value } = spec.expression.createPropertyExpression(width, spec.latest.paint_line["line-width"]);
	const at = (zoom, kind) => value.evaluate({ zoom }, { type: 2, properties: { class: kind } });
	for (const kind of ["motorway", "primary", "street", "service"]) for (let zoom = 5; zoom < 14; zoom += 0.25) assert.ok(at(zoom + 0.25, kind) >= at(zoom, kind) - 1e-6, `${kind} ${zoom}`);
	for (let zoom = 5; zoom < 20; zoom += 0.5) assert.ok(at(zoom, "motorway") > at(zoom, "street") && at(zoom, "street") > at(zoom, "service"), String(zoom));
});

test("the needle sews faster the faster the car goes, and rests when it is parked", () => {
	assert.equal(car.stitchesASecond(0), 0);
	assert.ok(car.stitchesASecond(5) < car.stitchesASecond(14) && car.stitchesASecond(14) < car.stitchesASecond(28));
	assert.ok(car.stitchesASecond(80) <= 2.4, "never a blur");
	const point = down => { const { lean, forward, height } = car.needleAt(down); return { high: height - Math.sin(lean) * car.TIP, front: forward + Math.cos(lean) * car.TIP }; };
	assert.ok(point(0).high > 1, "drawn out");
	assert.ok(point(1).high < -0.3, "through the cloth");
});

test("the needle points forward and stays within its bounds, at any speed", () => {
	const THREE = require("three"), model = car.createNeedle(), box = new THREE.Box3(), spotted = new THREE.Vector3();
	for (const [speed, accel] of [[0, 0], [6, 2], [14, 0], [30, -6], [0, 0]]) for (let i = 0; i < 40; i++) {
		model.update(1 / 30, speed, { accel, turn: 0, onScreen: 0 });
		model.group.updateMatrixWorld(true);
		if (i % 5) continue;
		model.group.traverse(mesh => {
			// The unseen cloth hides things and shows nothing itself.
			if (!mesh.isMesh || !mesh.visible || mesh.material.colorWrite === false) return;
			const at = mesh.geometry.getAttribute("position");
			for (let v = 0; v < at.count; v++) { spotted.fromBufferAttribute(at, v).applyMatrix4(mesh.matrixWorld); assert.ok(Number.isFinite(spotted.x + spotted.y + spotted.z)); if (spotted.y > -0.2) box.expandByPoint(spotted); }
		});
	}
	assert.ok(model.bounds.min.z <= box.min.z && model.bounds.max.z >= box.max.z && model.bounds.min.x <= box.min.x && model.bounds.max.x >= box.max.x && model.bounds.max.y >= box.max.y, JSON.stringify(box));
	assert.ok(box.max.z > -box.min.z, "its point reaches further than its thread");
	model.dispose();
});
