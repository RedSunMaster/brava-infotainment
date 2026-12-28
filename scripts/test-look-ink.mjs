// The ink map style: its layers on either map by day and at night, its paper and brush strokes, and the brush that is the car.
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
const { ink } = load("looks/ink"), { inkInfo } = load("looks/inkInfo"), paint = load("looks/inkPaint"), car = load("looks/inkCar"), { validate } = require("mapbox-gl/dist/style-spec/index.cjs");

/** As much of a map as a style needs. */
function fakeMap() {
	const layers = [], sources = {}, images = new Map(), settings = { showRoadLabels: true, showPlaceLabels: true, colorRoadLabels: "grey" };
	const at = id => layers.findIndex(layer => layer.id === id);
	return {
		layers, sources, images, settings, added: 0,
		getStyle: () => ({ layers, sources }), getLayer: id => layers[at(id)], getSource: id => sources[id], hasImage: id => images.has(id),
		addLayer(layer, before) { this.added++; layers.splice(before ? at(before) : layers.length, 0, structuredClone(layer)); }, removeLayer: id => layers.splice(at(id), 1),
		addSource: (id, source) => { sources[id] = source; }, removeSource: id => { delete sources[id]; }, addImage: (id, image) => images.set(id, image), removeImage: id => images.delete(id),
		setPaintProperty: (id, key, value) => { layers[at(id)].paint[key] = value; }, setConfigProperty: (_import, key, value) => { settings[key] = value; }, getConfigProperty: (_import, key) => settings[key] ?? null,
	};
}
const FONTS = "https://example.com/{fontstack}/{range}.pbf";
const pictures = value => typeof value === "string" ? (value.startsWith("brava-ink-") ? [value] : []) : value && typeof value === "object" ? Object.values(value).flatMap(pictures) : [];

test("every layer is valid and has its pictures and light, on both maps, by day and at night", () => {
	for (const offline of [false, true]) for (const period of ["day", "night"]) {
		const map = fakeMap(), where = `${offline ? "offline" : "online"} ${period}`;
		ink.apply(map, { offline, period });
		assert.ok(ink.isOn(map), where);
		const errors = validate({ version: 8, glyphs: FONTS, sources: map.sources, layers: map.layers.map(({ slot: _slot, ...layer }) => layer) });
		assert.deepEqual(errors.map(error => error.message), [], where);
		for (const layer of map.layers) {
			// The validator lets a zoom inside another curve through, which the map then refuses.
			for (const [key, value] of Object.entries({ ...layer.paint, ...layer.layout })) {
				const zooms = JSON.stringify(value).split('["zoom"]').length - 1;
				assert.ok(!zooms || (zooms === 1 && value[value[0] === "step" ? 1 : 2]?.[0] === "zoom"), `${where}: ${layer.id} ${key}`);
			}
			for (const name of pictures([layer.paint, layer.layout])) assert.ok(map.images.has(name), `${where}: ${name}`);
			const lit = layer.type === "symbol" ? "text-emissive-strength" : `${layer.type}-emissive-strength`;
			assert.equal(layer.paint[lit], 1, `${where}: ${layer.id}`);
		}
		assert.equal(map.layers[0].type, "background");
		assert.ok(map.layers.filter(layer => layer.type !== "symbol").length <= 17, where);
	}
});

test("the way driven is drawn on top, and its last stretch just as the rest is", () => {
	const map = fakeMap();
	ink.apply(map, { offline: false, period: "day" });
	const ids = map.layers.map(layer => layer.id.slice("brava-ink-".length)), layer = id => map.getLayer(`brava-ink-${id}`);
	assert.deepEqual(ids.slice(-4), ["bleed", "bleed-end", "stroke", "stroke-end"]);
	assert.ok(ids.indexOf("past") > ids.indexOf("bare"));
	for (const id of ["bleed", "stroke"]) assert.deepEqual(layer(id).paint, layer(`${id}-end`).paint);
	// See-through ink must not overlap itself where stretches meet.
	for (const id of ["bleed", "stroke"]) assert.equal(layer(id).layout["line-cap"], "butt");
});

test("night only changes paint, and swapping maps or taking it off leaves nothing", () => {
	const map = fakeMap();
	ink.apply(map, { offline: false, period: "day" });
	const added = map.added, day = JSON.stringify(map.layers.map(layer => layer.paint));
	assert.equal(car.brushInk.dark, false);
	ink.apply(map, { offline: false, period: "night" });
	assert.equal(map.added, added);
	assert.equal(car.brushInk.dark, true);
	assert.notEqual(JSON.stringify(map.layers.map(layer => layer.paint)), day);
	ink.apply(map, { offline: true, period: "night" });
	assert.equal(map.settings.showRoadLabels, true, "both maps' own names stay");
	assert.ok(!Object.values(map.sources).some(source => source.url), "nothing is asked of the internet");
	const placed = () => JSON.stringify(map.layers.map(({ paint: _paint, ...rest }) => rest)), before = placed();
	ink.apply(map, { offline: true, period: "day" });
	const kept = placed();
	ink.remove(map);
	ink.apply(map, { offline: true, period: "day" });
	assert.deepEqual([before, kept], [placed(), placed()], "only paint is ever brought up to date");
	ink.remove(map);
	assert.deepEqual([map.layers.length, Object.keys(map.sources).length, map.images.size, ink.isOn(map)], [0, 0, 0, false]);
});

/** How much neighbouring pixels differ, on average, across the join and everywhere else. */
function seam(picture, down) {
	const { width, height, data } = picture.data;
	const at = (x, y) => (y * width + x) * 4, apart = (a, b) => { let sum = 0; for (let c = 0; c < 4; c++) sum += Math.abs(data[a + c] - data[b + c]); return sum; };
	let join = 0, inside = 0;
	const long = down ? height : width, across = down ? width : height;
	for (let i = 0; i < across; i++) for (let j = 0; j < long; j++) {
		const next = (j + 1) % long, step = down ? apart(at(i, j), at(i, next)) : apart(at(j, i), at(next, i));
		if (next === 0) join += step / across; else inside += step / (across * (long - 1));
	}
	return { join, inside };
}
test("paper and washes repeat without a seam both ways, and strokes along their length", () => {
	const ink = paint.shade("#131217"), grey = paint.shade("#c3d0d3");
	for (const [name, picture, down] of [["paper", paint.paper(grey, 1), true], ["wash", paint.wash(grey, 12, 31, ink, 34), true], ["bleed", paint.bleed(ink), false], ...paint.DRYNESS.map((_, i) => [`stroke ${i}`, paint.stroke(i, ink, grey), false])])
		for (const way of down ? [false, true] : [false]) { const { join, inside } = seam(picture, way); assert.ok(join <= inside * 2.5 + 2, `${name}: ${join.toFixed(1)} at the join, ${inside.toFixed(1)} elsewhere`); }
	paint.forgetMasks();
});

test("the drier the brush the less ink, a wet one has no gaps, and none reaches the edge of its picture", () => {
	const ink = paint.shade("#131217"), covered = paint.DRYNESS.map((_, i) => { const { data } = paint.stroke(i, ink, ink).data; let sum = 0; for (let at = 3; at < data.length; at += 4) sum += data[at]; return sum / (data.length / 4) / 255; });
	for (let i = 1; i < covered.length; i++) assert.ok(covered[i] < covered[i - 1], covered.map(share => share.toFixed(2)).join(" "));
	assert.ok(covered.at(-1) > 0.2, "still seen at speed");
	const wet = paint.stroke(0, ink, ink).data;
	for (let x = 0; x < wet.width; x++) assert.equal(wet.data[(wet.height / 2 * wet.width + x) * 4 + 3], 255);
	for (const picture of [paint.bleed(ink), paint.stroke(0, ink, ink)]) for (let x = 0; x < picture.data.width; x++) assert.ok(picture.data.data[x * 4 + 3] < 40);
});

test("night is dark, and names stand out from the paper in both", () => {
	const light = ([r, g, b]) => (r * 0.3 + g * 0.59 + b * 0.11) / 255;
	const seen = period => { const map = fakeMap(); ink.apply(map, { offline: true, period }); const data = map.images.get(`brava-ink-paper-${period}`).data; return { paper: light(data), name: light(paint.shade(map.settings.offlineRoadLabels)) }; };
	const day = seen("day"), night = seen("night");
	assert.ok(night.paper < 0.15 && day.paper > 0.85);
	assert.ok(day.paper - day.name > 0.6 && night.name - night.paper > 0.6);
	assert.equal(inkInfo.route.length, 2);
});

/** The furthest any point goes, over all the bristles. */
const spread = (splay, bend) => { const points = new Float32Array(car.BRISTLE_POINTS * 3); car.layBristles(points, splay, bend); const reach = { left: -Infinity, right: Infinity, front: -Infinity, low: Infinity }; for (let i = 0; i < points.length; i += 3) { reach.left = Math.max(reach.left, points[i]); reach.right = Math.min(reach.right, points[i]); reach.front = Math.max(reach.front, points[i + 2]); reach.low = Math.min(reach.low, points[i + 1]); assert.ok(Number.isFinite(points[i] + points[i + 1] + points[i + 2])); } return reach; };
test("the bristles gather to a point ahead, fan out with speed, and never go through the road", () => {
	const still = spread(0, 0), fast = spread(1, 0), left = spread(0.3, 1.4), right = spread(0.3, -1.4);
	assert.ok(still.front > car.TIP_Z - 0.3 && still.front < 7);
	assert.ok(fast.left - fast.right > still.left - still.right + 0.5);
	assert.ok(left.left > still.left - 0.01 && right.right < still.right + 0.01);
	for (const reach of [still, fast, left, right]) assert.ok(reach.low > 0);
});

test("whatever the drive, the brush stays inside the bounds it gives, and lets go of everything", () => {
	const THREE = require("three"), brush = ink.createCar();
	const frames = [[0, 0, 0], [35, 3, 0], [15, 0, 60], [15, 0, -60], [12, -9, 20], [0, 0, 0]];
	for (const [speed, accel, turn] of frames) for (let i = 0; i < 90; i++) {
		brush.update(1 / 30, speed, { accel, turn, onScreen: 0 });
		if (i % 15) continue;
		const box = new THREE.Box3();
		brush.group.updateMatrixWorld(true);
		brush.group.traverse(part => { if (part.isMesh && part.visible) box.expandByObject(part, true); });
		// The ring's picture is empty at its corners.
		assert.ok(box.min.y >= -0.01 && box.max.y < brush.bounds.max.y, `height ${box.max.y}`);
		assert.ok(box.min.z > brush.bounds.min.z && box.max.z < brush.bounds.max.z, `length ${box.min.z} to ${box.max.z}`);
	}
	let gone = 0;
	const parts = new Set();
	brush.group.traverse(part => { if (part.isMesh) { parts.add(part.geometry); parts.add(part.material); } });
	for (const part of parts) part.addEventListener("dispose", () => gone++);
	brush.dispose();
	assert.equal(gone, parts.size);
});
