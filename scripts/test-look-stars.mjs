// The Constellations map style: its star field, its layers on either map by day and night, and its comet.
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
const sky = load("looks/starsSky"), comet = load("looks/starsComet"), look = load("looks/stars"), { starsInfo } = load("looks/starsInfo"), { streetData } = load("lib/streetData");
const { validate } = require("mapbox-gl/dist/style-spec/index.cjs");
const PX = sky.SKY_PIXELS, near = (a, b, by = 1e-6) => Math.abs(a - b) <= by;

/** Enough of a map to put a style on. It keeps what it is given. */
function fakeMap() {
	const layers = [], sources = {}, images = new Set(), warned = [];
	return {
		layers, sources, images, warned,
		getStyle: () => ({ layers, sources }), getLayer: id => layers.find(layer => layer.id === id), getSource: id => sources[id],
		addSource: (id, source) => { sources[id] = source; }, removeSource: id => { delete sources[id]; },
		addLayer: (layer, before) => { const at = layers.findIndex(other => other.id === before); layers.splice(at < 0 ? layers.length : at, 0, layer); },
		removeLayer: id => { layers.splice(layers.findIndex(layer => layer.id === id), 1); },
		setPaintProperty: (id, key, value) => { layers.find(layer => layer.id === id).paint[key] = value; }, getPaintProperty: (id, key) => layers.find(layer => layer.id === id).paint[key],
		hasImage: name => images.has(name), addImage: name => images.add(name), removeImage: name => images.delete(name),
		setConfigProperty: () => {}, getConfigProperty: () => null,
	};
}

test("a star near the edge of a tile is in the tile beside it too, in the same place", () => {
	for (const at of [{ z: 16, x: 64190, y: 41585 }, { z: 5, x: 31, y: 20 }, { z: 10, x: 1002, y: 649 }]) {
		const left = sky.starsIn(at), right = sky.starsIn({ ...at, x: at.x + 1 });
		const shared = left.filter(star => star.x + star.radius > PX), there = right.filter(star => star.x - star.radius < 0);
		for (const star of shared) assert.ok(right.some(other => near(other.x, star.x - PX, 0.01) && near(other.y, star.y, 0.01)), "it goes on next door");
		for (const star of there.filter(star => star.x > -10)) assert.ok(left.some(other => near(other.x, star.x + PX, 0.01) && near(other.y, star.y, 0.01)) || star.x > 0);
	}
});

test("zooming in keeps the stars where they were, and brings up new ones", () => {
	const above = { z: 15, x: 32095, y: 20792 }, out = sky.starsIn(above), into = sky.starsIn({ z: 16, x: above.x * 2, y: above.y * 2 });
	// All but the very oldest, which have gone.
	const corner = out.filter(star => star.x > 5 && star.y > 5 && star.x < PX / 2 - 5 && star.y < PX / 2 - 5);
	const kept = corner.filter(star => into.some(other => near(other.x, star.x * 2, 0.01) && near(other.y, star.y * 2, 0.01)));
	assert.ok(kept.length > corner.length * 0.9, `${kept.length} of ${corner.length}`);
	assert.ok(into.length > kept.length * 2);
});

test("a tile is always the same, and not like the next one", () => {
	const at = { z: 12, x: 4010, y: 2598 };
	assert.deepEqual(sky.starsIn(at), sky.starsIn({ ...at }));
	assert.notDeepEqual(sky.starsIn(at).slice(-20), sky.starsIn({ ...at, x: 4011 }).slice(-20));
	assert.ok(sky.starsIn(at).length > 200 && sky.starsIn(at).length < 1600);
	assert.ok(sky.starsIn({ z: 0, x: 0, y: 0 }).every(star => Number.isFinite(star.x + star.y + star.radius) && star.light > 0 && star.light <= 1));
});

test("the mist joins from tile to tile, right round the Earth, and never glares", () => {
	const same = (a, b) => a.every((part, i) => near(part, b[i], 1e-6));
	for (const [z, x, y, next] of [[16, 64190, 41585, 64191], [3, 7, 4, 0], [0, 0, 0, 0]]) for (const down of [0.1, 0.5, 0.9]) assert.ok(same(sky.mistAt({ z, x, y }, 1, down), sky.mistAt({ z, x: next, y }, 0, down)), `${z}/${x}`);
	for (let i = 0; i < 200; i++) assert.ok(Math.max(...sky.mistAt({ z: 9, x: i, y: 300 }, 0.3, 0.7)) < 70);
});

test("a sky tile that comes in lets go of the closer ones it replaces", () => {
	const heard = {}, map = { on: (name, listener) => { heard[name] = listener; }, off: (name, listener) => { if (heard[name] === listener) delete heard[name]; } };
	const source = sky.skySource(), tile = {}, other = {};
	source.onAdd(map);
	heard.sourcedata({ source: { type: "custom" }, tile });
	heard.sourcedata({ source: { type: "raster", tileSize: 256 }, tile: other });
	heard.sourcedata({ source: { type: "custom" } });
	assert.equal(tile.fadeEndTime, 0, "Mapbox reads this as a fade that is over");
	assert.deepEqual(other, {}, "the map's own tiles are left alone");
	source.onRemove(map);
	assert.deepEqual(heard, {});
	assert.match(readFileSync(require.resolve("mapbox-gl"), "utf8"), /void 0!==\w+\.fadeEndTime&&\w+\.fadeEndTime<=/, "Mapbox still looks at it");
});

test("its layers are valid on either map, by day and by night, and all of it comes off again", () => {
	const warn = console.warn, warnings = [];
	console.warn = (...words) => warnings.push(words.join(" "));
	try {
		for (const offline of [false, true]) {
			const map = fakeMap();
			map.layers.push({ id: "route-casing", type: "line" }, { id: "route", type: "line" });
			for (const period of ["day", "night"]) {
				look.stars.apply(map, { offline, period });
				assert.ok(look.stars.isOn(map));
				const ours = map.layers.filter(layer => layer.id.startsWith("brava-stars-"));
				const sources = Object.fromEntries(Object.entries(map.sources).map(([id, source]) => [id, source.type === "custom" ? { type: "raster", tiles: ["x"] } : source]));
				const errors = validate({ version: 8, glyphs: "x://{fontstack}/{range}", sources, layers: ours });
				assert.deepEqual(errors.map(error => error.message), []);
				for (const layer of ours) for (const part of layer.type === "symbol" ? [layer.layout["icon-image"] && "icon", layer.layout["text-field"] && "text"].filter(Boolean) : [layer.type]) assert.equal(layer.paint[`${part}-emissive-strength`], 1, layer.id);
				// The ground goes under the route, and only that may be drawn again with every frame.
				const route = map.layers.findIndex(layer => layer.id === "route-casing");
				for (const layer of map.layers.slice(0, route)) assert.ok(["background", "raster", "fill", "line"].includes(layer.type), layer.id);
				assert.equal(map.layers[0].type, "background");
			}
			// Swapping maps while it is on.
			look.stars.apply(map, { offline: !offline, period: "day" });
			assert.ok(look.stars.isOn(map));
			assert.ok(!Object.keys(streetData(offline).sources).some(id => map.sources[id]));
			look.stars.remove(map);
			assert.deepEqual([map.layers.map(layer => layer.id), Object.keys(map.sources), map.images.size], [["route-casing", "route"], [], 0]);
			assert.ok(!look.stars.isOn(map));
		}
		assert.deepEqual(warnings, []);
	} finally { console.warn = warn; }
});

test("few layers are drawn while driving", () => {
	const map = fakeMap();
	look.stars.apply(map, { offline: false, period: "day" });
	for (const zoom of [15.3, 16.5, 17.6]) assert.ok(map.layers.filter(layer => (layer.minzoom ?? 0) <= zoom && (layer.maxzoom ?? 24) > zoom).length <= 14);
});

test("the star chart has lines round the Earth, and a figure within New Zealand", () => {
	const [grid, figure] = look.chartLines().features;
	assert.ok(grid.geometry.coordinates.length > 30 && !grid.properties.figure && figure.properties.figure);
	for (const [lng, lat] of figure.geometry.coordinates.flat()) assert.ok(lng > 166 && lng < 179 && lat > -47.5 && lat < -34, `${lng}, ${lat}`);
});

test("a star's picture is brightest in the middle and gone at its edge", () => {
	const { data: { width, data } } = look.flare(64, [100, 150, 255]), light = (x, y) => data[(y * width + x) * 4 + 3];
	assert.ok(light(32, 32) > 240);
	for (let i = 0; i < width; i++) assert.ok(light(i, 0) < 8 && light(0, i) < 8 && light(i, width - 1) < 8);
	assert.ok(light(48, 32) > light(44, 44), "a cross");
});

test("the comet points forward, and its tail grows with speed but never past its bounds", () => {
	const points = comet.crystal(), z = [...points].filter((_, i) => i % 3 === 2);
	assert.equal(points.length, 12 * 9);
	assert.ok(Math.max(...z) > 2 * -Math.min(...z), "the long point is in front");
	assert.ok(comet.tailLength(0) < comet.tailLength(8) && comet.tailLength(8) < comet.tailLength(20));
	const car = comet.createComet(), uniforms = car.group.children.find(child => child.material?.uniforms).material.uniforms;
	const run = (seconds, speed, motion) => { for (let t = 0; t < seconds; t += 1 / 30) car.update(1 / 30, speed, { accel: 0, turn: 0, onScreen: 0, ...motion }); };
	run(6, 60, { accel: 9, turn: 200 });
	assert.ok(uniforms.length.value <= -car.bounds.min.z + 1e-6 && uniforms.length.value > 30);
	assert.ok(uniforms.length.value * 0.32 * uniforms.turn.value <= car.bounds.max.x);
	run(8, 0);
	assert.ok(near(uniforms.length.value, comet.tailLength(0), 0.1), "short again when parked");
	const beats = []; for (let i = 0; i < 120; i++) { car.update(1 / 30, 0, { accel: 0, turn: 0, onScreen: 0 }); beats.push(uniforms.beat.value); }
	assert.ok(Math.max(...beats) - Math.min(...beats) > 0.2, "it breathes");
	car.dispose();
});

test("the route is not the colour of roads, gold or the comet, and there is a sky", () => {
	for (const colour of starsInfo.route) { const [r, g, b] = [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16)); assert.ok(g > r + 100 && g > b + 50, colour); }
	assert.equal(starsInfo.sky.length, 2);
	assert.ok(starsInfo.sky.every(({ stars }) => stars > 0 && stars <= 1));
});
