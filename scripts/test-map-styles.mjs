// Map styles: which one shows, how they share the basemap's settings with the app, and the Minecraft map's pixels.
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
const looks = load("lib/mapLooks"), settings = load("lib/basemapSettings"), blocks = load("lib/blockMap"), style = load("lib/minecraftStyle"), { POINTER } = load("lib/minecraftPointer");

test("playing Pac-Man shows its board whatever style is chosen, and the chosen one comes back", () => {
	for (const { id } of looks.MAP_LOOKS) {
		assert.equal(looks.shownLook(id, "pacman"), "pacman");
		for (const game of ["off", "fog", "ghost"]) assert.equal(looks.shownLook(id, game), id);
	}
	assert.deepEqual(looks.MAP_LOOKS.map(look => look.id), ["default", "pacman", "minecraft", "rug", "lava", "stitched", "ink", "stars", "sea", "circuit", "comic"]);
	assert.equal(looks.isMapLook("minecraft"), true);
	assert.equal(looks.isMapLook("lego"), false);
});

test("the Minecraft map is only seen from above, Pac-Man's only while playing", () => {
	assert.equal(looks.seenFromAbove("minecraft", "off"), true);
	assert.equal(looks.seenFromAbove("pacman", "off"), false);
	assert.equal(looks.seenFromAbove("pacman", "pacman"), true);
	assert.equal(looks.seenFromAbove("default", "fog"), false);
});

test("a style's own layers are not places to tap, and go under everything the app draws", () => {
	assert.equal(looks.isLookLayer("brava-minecraft-map"), true);
	assert.equal(looks.isLookLayer("brava-pacman-walls"), true);
	assert.equal(looks.isLookLayer("brava-heat-lines"), false);
	const has = ids => ({ getLayer: id => ids.includes(id) });
	assert.equal(looks.lowestDrawing(has(["route", "route-casing", "brava-traffic"])), "brava-traffic");
	assert.equal(looks.lowestDrawing(has(["route", "route-casing"])), "route-casing");
	assert.equal(looks.lowestDrawing(has([])), undefined);
});

function basemap(start) {
	const now = { ...start };
	return { now, setConfigProperty: (_import, key, value) => { now[key] = value; }, getConfigProperty: (_import, key) => now[key] ?? null };
}
test("a style's settings hold while it is on, and what the app asked for meanwhile is there afterwards", () => {
	const map = basemap({ showRoadLabels: true, show3dTrees: false, colorRoads: "grey" });
	settings.setStyleSettings(map, { showRoadLabels: false, colorRoads: "black" });
	assert.deepEqual(map.now, { showRoadLabels: false, show3dTrees: false, colorRoads: "black" });
	settings.setBasemapSetting(map, "showRoadLabels", true);
	settings.setBasemapSetting(map, "show3dTrees", true);
	assert.equal(map.now.showRoadLabels, false, "the style holds it");
	assert.equal(map.now.show3dTrees, true, "the style does not mind");
	// Straight to another style, which leaves the roads alone.
	settings.setStyleSettings(map, { showRoadLabels: false });
	assert.equal(map.now.colorRoads, "grey");
	settings.setBasemapSetting(map, "showRoadLabels", false);
	settings.setStyleSettings(map, {});
	assert.equal(map.now.showRoadLabels, false, "turned off by the app while the style was on");
	assert.deepEqual(settings.settingsWithoutStyle(map), { showRoadLabels: false, colorRoads: "grey", show3dTrees: true });
});

/** A tile with one feature a layer. `shape` is in tile units (0 to 4096). */
const tile = layers => ({ layers: Object.fromEntries(Object.entries(layers).map(([name, features]) => [name, {
	extent: 4096, length: features.length,
	feature: i => ({ type: features[i].type ?? 3, id: features[i].id ?? i, properties: features[i].props ?? {}, loadGeometry: () => features[i].rings.map(ring => ring.map(([x, y]) => ({ x, y }))) }),
}])) });
const box = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
const pixel = (picture, x, y) => [...picture.slice((y * blocks.BLOCKS + x) * 4, (y * blocks.BLOCKS + x) * 4 + 4)];
const shades = colour => [180, 220, 255].map(shade => colour.map(part => Math.round((part * shade) / 255)));
const isBlock = (got, colour) => shades(colour).some(shade => shade.every((part, i) => Math.abs(part - got[i]) <= 1));
const GRASS = [127, 178, 56], WATER = [64, 64, 255], STONE = [112, 112, 112], ICE_WHITE = [255, 255, 255], SAND = [247, 233, 163];
// A tile drawn from itself, so the shapes below are where they say.
const at = { z: 15, x: 16000, y: 20000 };

test("an empty tile is grass, every pixel solid", () => {
	const picture = blocks.drawBlocks(at, {});
	assert.equal(picture.length, blocks.BLOCKS ** 2 * 4);
	for (let i = 3; i < picture.length; i += 4) assert.equal(picture[i], 255);
	assert.ok(isBlock(pixel(picture, 64, 64), GRASS));
});

test("water, its beach, and a road over it, by either map's names", () => {
	for (const [layer, props] of [["road", { class: "primary" }], ["roads", { kind: "major_road", kind_detail: "primary" }]]) {
		const picture = blocks.drawBlocks(at, { streets: { at, tile: tile({ water: [{ rings: box(2048, -400, 4500, 4500) }], [layer]: [{ type: 2, props, rings: [[[0, 1024], [4096, 1024]]] }] }) } });
		assert.ok(isBlock(pixel(picture, 10, 100), GRASS));
		assert.ok(isBlock(pixel(picture, 63, 100), SAND));
		assert.ok(isBlock(pixel(picture, 100, 100), WATER));
		assert.ok(isBlock(pixel(picture, 100, 32), [76, 76, 76]), "the bridge");
	}
});

test("a tunnel is not on the surface", () => {
	const picture = blocks.drawBlocks(at, { streets: { at, tile: tile({ road: [{ type: 2, props: { class: "primary", structure: "tunnel" }, rings: [[[0, 1024], [4096, 1024]]] }] }) } });
	assert.ok(isBlock(pixel(picture, 100, 32), GRASS));
});

test("ground that rises to the south is lighter, and that falls is darker", () => {
	const flat = pixel(blocks.drawBlocks(at, { ground: () => 100 }), 64, 64), up = pixel(blocks.drawBlocks(at, { ground: (_x, y) => y * 5000 }), 64, 64), down = pixel(blocks.drawBlocks(at, { ground: (_x, y) => -y * 5000 }), 64, 64);
	assert.ok(up[1] > flat[1] && flat[1] > down[1], `${up} ${flat} ${down}`);
});

test("neighbouring tiles agree where they meet", () => {
	// A road crossing the join, and a lake over it, seen from the tile above both.
	const above = { z: 14, x: 8000, y: 10000 }, streets = { at: above, tile: tile({ water: [{ rings: box(1500, 500, 2600, 1500) }], road: [{ type: 2, props: { class: "secondary" }, rings: [[[0, 1800], [4096, 1800]]] }] }) };
	const left = blocks.drawBlocks({ z: 15, x: 16000, y: 20000 }, { streets }), right = blocks.drawBlocks({ z: 15, x: 16001, y: 20000 }, { streets });
	for (let y = 0; y < blocks.BLOCKS; y++) for (const colour of [GRASS, WATER, STONE, SAND]) assert.equal(isBlock(pixel(left, blocks.BLOCKS - 1, y), colour), isBlock(pixel(right, 0, y), colour), `row ${y}`);
});

test("far out the land comes from what covers it, and is desert where nothing does", () => {
	const world = { z: 0, x: 0, y: 0 };
	const picture = blocks.drawBlocks(world, { cover: { at: world, tile: tile({ landcover: [{ props: { class: "snow" }, rings: box(0, 0, 2048, 4096) }] }) } });
	assert.ok(isBlock(pixel(picture, 20, 64), ICE_WHITE));
	assert.ok(isBlock(pixel(picture, 100, 64), SAND));
});

test("a tile is drawn from the one above it, and no deeper than there is", () => {
	assert.deepEqual(blocks.sourceTile({ z: 17, x: 9, y: 6 }, 16), { z: 16, x: 4, y: 3 });
	assert.deepEqual(blocks.sourceTile({ z: 17, x: 9, y: 6 }, 14), { z: 14, x: 1, y: 0 });
	assert.deepEqual(blocks.sourceTile({ z: 0, x: 0, y: 0 }, 16), { z: 0, x: 0, y: 0 });
});

test("heights are read evenly between points and carried past the edge of their tile", () => {
	const size = 4, metres = Float32Array.from({ length: 16 }, (_, i) => (i % 4) * 10 + Math.floor(i / 4) * 100);
	const ground = style.groundFrom({ size, metres }, { z: 1, x: 1, y: 0 }, { z: 0, x: 0, y: 0 });
	assert.ok(Math.abs(ground(0, 0) - (1.5 * 10 - 0.5 * 100)) < 1e-3);
	assert.ok(Math.abs(ground(1, 1) - (3.5 * 10 + 1.5 * 100)) < 1e-3);
	assert.ok(ground(0.5, -0.1) < ground(0.5, 0));
});

test("a tile is fetched once, again if it failed, and the oldest is forgotten", async () => {
	let asked = 0, works = false;
	const get = style.remembered(2, async ({ x }) => { asked++; if (!works) throw new Error("no signal"); return x; });
	await assert.rejects(get({ z: 1, x: 0, y: 0 }));
	works = true;
	await new Promise(setImmediate);
	assert.equal(await get({ z: 1, x: 0, y: 0 }), 0);
	assert.equal(await get({ z: 1, x: 0, y: 0 }), 0);
	assert.equal(asked, 2);
	await get({ z: 1, x: 1, y: 0 }); await get({ z: 1, x: 2, y: 0 }); await get({ z: 1, x: 0, y: 0 });
	assert.equal(asked, 5);
});

test("tiles missed with no signal are asked for again once it is back, without touching the map before then", async t => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
	let signal = false, cleared = 0;
	const get = async () => { if (!signal) throw new Error("no signal"); return null; };
	const source = style.blockSource({ streets: get, cover: get, heights: null, deepest: 16 });
	source.clearTiles = () => { cleared++; };
	source.update = () => undefined;
	const settle = async () => { for (let i = 0; i < 30; i++) { await new Promise(setImmediate); t.mock.timers.tick(4); } };
	assert.equal(await source.loadTile({ z: 15, x: 1, y: 1 }, { signal: new AbortController().signal }), undefined);
	t.mock.timers.tick(5000); await settle();
	assert.equal(cleared, 0);
	signal = true;
	t.mock.timers.tick(5000); await settle();
	assert.equal(cleared, 1);
	const drawn = source.loadTile({ z: 15, x: 1, y: 1 }, { signal: new AbortController().signal });
	await settle();
	assert.equal((await drawn).width, blocks.BLOCKS);
	source.onRemove({ off() {} });
});

test("the pointer is the game's own, even on both sides and pointing forward", () => {
	assert.deepEqual(POINTER, ["..K..", ".KDK.", ".KGK.", "KGWGK", "KWWWK", "KGWGK", "KDGDK", ".KKK."]);
	const count = row => [...row].filter(pixel => pixel !== ".").length;
	for (const row of POINTER) { assert.equal(row.length, POINTER[0].length); assert.equal([...row].reverse().join(""), row); }
	assert.equal(count(POINTER[0]), 1);
});

test("tiles the map has moved on from are neither fetched nor drawn", async () => {
	globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
	const asked = [];
	let answer;
	const signalBack = new Promise(resolve => { answer = resolve; });
	const get = async at => { asked.push(`${at.z}/${at.x}/${at.y}`); await signalBack; return null; };
	const source = style.blockSource({ streets: get, cover: get, heights: null, deepest: 22 });
	const passed = Array.from({ length: 200 }, (_, i) => { const stop = new AbortController(); return { stop, tile: source.loadTile({ z: 10, x: i * 2, y: 0 }, { signal: stop.signal }) }; });
	const here = source.loadTile({ z: 17, x: 0, y: 0 }, { signal: new AbortController().signal });
	for (const { stop } of passed) stop.abort();
	answer();
	assert.equal((await here).width, blocks.BLOCKS);
	assert.deepEqual(await Promise.all(passed.map(({ tile }) => tile)), Array(200).fill(undefined));
	assert.ok(asked.length < 20, `${asked.length} fetched`);
	// One of them is wanted again.
	assert.equal((await source.loadTile({ z: 10, x: 0, y: 0 }, { signal: new AbortController().signal })).width, blocks.BLOCKS);
	source.onRemove({ off() {} });
	assert.equal(await source.loadTile({ z: 10, x: 2, y: 0 }, { signal: new AbortController().signal }), undefined);
});

// The styles made of map layers (src/looks).
const { layeredLook, coasts } = load("looks/layeredLook"), { Trail } = load("looks/lookData"), mapStyle = load("lib/mapStyle");

/** Enough of a Mapbox map to put layers on. `refuse` names a layer it will not take. */
function mapDouble() {
	const layers = [], sources = {}, images = new Set(), calls = [];
	const at = id => layers.findIndex(layer => layer.id === id);
	return {
		layers, sources, images, calls, refuse: undefined,
		setConfigProperty() {}, getConfigProperty: () => null,
		getStyle: () => ({ layers: [...layers], sources: { ...sources } }),
		getLayer: id => layers[at(id)], getSource: id => sources[id], hasImage: id => images.has(id),
		addSource: (id, source) => { assert.ok(source, `source ${id}`); assert.ok(!sources[id]); sources[id] = source; },
		addLayer(layer, before) { if (layer.id === this.refuse) throw new Error("Style is not done loading"); assert.ok(at(layer.id) < 0); layers.splice(before ? at(before) : layers.length, 0, layer); },
		addImage: id => images.add(id), removeImage: id => images.delete(id),
		removeLayer: id => layers.splice(at(id), 1),
		removeSource: id => { assert.ok(!layers.some(layer => layer.source === id), `${id} still used`); delete sources[id]; },
		setPaintProperty: (...call) => calls.push(call),
	};
}
const sample = () => layeredLook({
	id: "rug", settings: ({ dark }) => ({ colorRoadLabels: dark ? "white" : "black" }), pictures: () => ({ dots: { data: { width: 1, height: 1, data: new Uint8Array(4) } } }),
	layers: scene => {
		const { far, near } = coasts(scene, [{ id: "water", type: "fill", source: "streets", ...scene.data.water, paint: { "fill-color": "#00f" } }], { "fill-color": "#eee" });
		return [
		{ id: "ground", type: "background", paint: { "background-color": scene.dark ? "#111" : "#eee", "background-emissive-strength": 1 } },
		...far, ...near,
		{ id: "way", type: "line", source: "trail", paint: { "line-color": "#f00" } },
		];
	},
});

test("a layered style goes under the route in its own order, follows the time of day, and leaves nothing behind", () => {
	const map = mapDouble(), look = sample();
	map.layers.push({ id: "route" });
	look.apply(map, { offline: false, period: "day" });
	assert.deepEqual(map.layers.map(layer => layer.id), ["brava-rug-ground", "brava-rug-water", "brava-rug-way", "route"]);
	assert.equal(look.isOn(map), true);
	look.apply(map, { offline: false, period: "day" });
	assert.deepEqual(map.calls, []);
	look.apply(map, { offline: false, period: "night" });
	assert.deepEqual(map.calls, [["brava-rug-ground", "background-color", "#111"]]);
	look.remove(map);
	assert.deepEqual([map.layers.map(layer => layer.id), Object.keys(map.sources), map.images.size, look.isOn(map)], [["route"], [], 0, false]);
});

test("a layered style is drawn afresh from the other map when that one comes on", () => {
	const map = mapDouble(), look = sample();
	look.apply(map, { offline: false, period: "day" });
	look.apply(map, { offline: true, period: "day" });
	assert.deepEqual(map.layers.map(layer => layer.id), ["brava-rug-ground", "brava-rug-water-world", "brava-rug-mainland-0", "brava-rug-water", "brava-rug-way"]);
	assert.ok(!map.sources["brava-streets"] && map.sources["brava-offline-streets"] && map.sources["brava-offline-streets-world"]);
});

test("a layered style that could only partly go on is not on, and is finished the next time", t => {
	t.mock.method(console, "warn", () => undefined);
	const map = mapDouble(), look = sample();
	map.refuse = "brava-rug-water";
	look.apply(map, { offline: false, period: "day" });
	assert.equal(look.isOn(map), false);
	map.refuse = undefined;
	look.apply(map, { offline: false, period: "day" });
	assert.equal(look.isOn(map), true);
	assert.deepEqual(map.layers.map(layer => layer.id), ["brava-rug-ground", "brava-rug-water", "brava-rug-way"]);
});

test("a layered style's settings follow the time of day too", () => {
	const map = mapDouble(), look = sample(), set = [];
	map.setConfigProperty = (_import, key, value) => set.push([key, value]);
	for (const period of ["day", "night"]) look.apply(map, { offline: false, period });
	assert.deepEqual(set, [["colorRoadLabels", "black"], ["colorRoadLabels", "white"]]);
});

test("the shared streets of a housing estate are roads on the downloaded map too", () => {
	const { streetData } = load("lib/streetData"), { filter } = streetData(true).roads;
	const { expression } = require("mapbox-gl/dist/style-spec/index.cjs");
	const isRoad = (kind, kind_detail) => expression.createExpression(filter).value.evaluate({ zoom: 15 }, { type: 2, properties: { kind, kind_detail } });
	assert.deepEqual([isRoad("minor_road", "residential"), isRoad("other", "living_street"), isRoad("other", "raceway"), isRoad("path", "footway")], [true, true, false, false]);
});

test("zooming out of the blocks lets go of the closer tiles, which Mapbox would keep on top", () => {
	const heard = {}, map = { on: (name, listener) => { heard[name] = listener; }, off: name => { delete heard[name]; } };
	const source = style.blockSource({ streets: async () => null, cover: async () => null, heights: null, deepest: 22 }), tile = {};
	source.onAdd(map);
	heard.sourcedata({ source: { type: "custom" }, tile });
	assert.equal(tile.fadeEndTime, 0);
	source.onRemove(map);
	assert.deepEqual(heard, {});
});

const north = metres => [172.6, -43.5 + metres / 111_195];
test("the trail follows the car without gaps, in stretches of one speed", () => {
	const trail = new Trail();
	for (let m = 0; m <= 1000; m += 5) trail.add(north(m), m < 500 ? 7 : 22);
	const all = [...trail.done().features, ...trail.end(north(1003)).features];
	assert.deepEqual([...new Set(all.map(stretch => stretch.properties.speed))], [7.5, 22.5]);
	for (let i = 1; i < all.length; i++) assert.deepEqual(all[i].geometry.coordinates[0], all[i - 1].geometry.coordinates.at(-1));
	assert.deepEqual(all.at(-1).geometry.coordinates.at(-1), north(1003));
	assert.ok(Math.abs(trail.length - 1000) < 1);
	assert.ok(all.flatMap(stretch => stretch.geometry.coordinates).length < 60, "straight road, few points");
});

test("the trail is not drawn across a jump, nor cut up by a speed on the edge of two steps", () => {
	const trail = new Trail();
	for (let m = 0; m <= 200; m += 5) trail.add(north(m), m % 10 ? 9.8 : 10.2);
	assert.equal(trail.done().features.length, 0);
	for (let m = 5000; m <= 5100; m += 5) trail.add(north(m), 10);
	assert.equal(trail.done().features.length, 1);
	assert.deepEqual(trail.end(null).features[0].geometry.coordinates[0], north(5000));
	assert.ok(trail.length < 310);
	trail.clear();
	assert.deepEqual([trail.done().features.length, trail.end(north(0)).features.length, trail.length], [0, 0, 0]);
});

test("each style has a light of its own, and names on the globe match a style that is dark at night", () => {
	const light = () => { let got; mapStyle.setLightPreset({ setConfigProperty: (_import, _key, value) => { got = value; } }, "day", false); return got; };
	mapStyle.setMapLook("rug", "night"); assert.equal(light(), "night");
	mapStyle.setMapLook("rug", "dusk"); assert.equal(light(), "day");
	mapStyle.setMapLook("sea", "day"); assert.equal(light(), "night");
	mapStyle.setMapLook("default", "night"); assert.equal(light(), "day");
	for (const { route, id } of looks.MAP_LOOKS) for (const colour of route) assert.match(colour, /^#[0-9a-f]{6}$/i, id);
});
