import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const src = join(dirname(fileURLToPath(import.meta.url)), "../src");

/** Loads a TypeScript module from src, with its relative imports loaded the same way unless `stubs` replaces them. */
function load(path, stubs = {}, cache = new Map()) {
	const file = join(src, `${path}.ts`);
	if (cache.has(file)) return cache.get(file).exports;
	const module = { exports: {} };
	cache.set(file, module);
	const compiled = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2021 } }).outputText;
	const localRequire = name => {
		if (name in stubs) return stubs[name];
		if (name.startsWith(".")) return load(join(dirname(path), name), stubs, cache);
		return require(name);
	};
	new Function("require", "module", "exports", compiled)(localRequire, module, module.exports);
	return module.exports;
}

const { byPreset, hideable, offlineBasemap, scaled } = load("lib/offlineStyle");
const { tileAddress } = load("lib/offlineMaps");
const { wantOffline, networkFailure, rootStyle, basemapFailed, basemapTileUnder, mapDrawn } = load("lib/mapSource", { "./mapStyle": { MAP_STYLE: "mapbox://styles/mapbox/standard", applyTerrain() {} } });
const pending = load("lib/explorePending", { "./exploration": load("lib/exploration") });
const spec = require("mapbox-gl/dist/style-spec/index.cjs");

test("the map counts as there once a piece of the basemap under the middle of the screen has come", () => {
	const point = { x: 0.3, y: 0.4 };
	const tile = (z, x = Math.floor(0.3 * 2 ** z), y = Math.floor(0.4 * 2 ** z)) => ({ tileID: { canonical: { z, x, y } } });
	const basemap = { scope: "basemap" };
	assert.equal(basemapTileUnder({ tile: tile(14), style: basemap }, point), true);
	assert.equal(basemapTileUnder({ tile: tile(14, 1, 1), style: basemap }, point), false, "somewhere else");
	assert.equal(basemapTileUnder({ tile: tile(14), style: { scope: "" } }, point), false, "traffic, hills or clouds");
	assert.equal(basemapTileUnder({ tile: tile(2), style: basemap }, point), false, "from far out");
	assert.equal(basemapTileUnder({ tile: tile(14), style: basemap, sourceDataType: "error" }, point), false, "failed");
	assert.equal(basemapTileUnder({ style: basemap }, point), false);
});

test("a map of one colour is not drawn yet", () => {
	const canvas = pixel => ({ width: 100, height: 200, getContext: () => ({ getParameter: () => "own", bindFramebuffer() {}, readPixels: (x, y, w, h, format, type, row) => { for (let i = 0; i < w; i++) row.set([pixel(i, y), 20, 40, 255], i * 4); } }) });
	assert.equal(mapDrawn(canvas(() => 30)), false);
	assert.equal(mapDrawn(canvas((x, y) => y > 100 ? x : 30)), false, "only the far half");
	assert.equal(mapDrawn(canvas(x => x)), true);
});

test("tile addresses are read from bravamap://tiles/z/x/y.mvt and nothing else", () => {
	assert.deepEqual(tileAddress("tiles", "/14/16247/10203.mvt"), [14, 16247, 10203]);
	assert.equal(tileAddress("fonts", "/14/1/2.mvt"), null);
	assert.equal(tileAddress("tiles", "/2/4/1.mvt"), null, "x past the edge of the world at that zoom");
	assert.equal(tileAddress("tiles", "/../../etc/passwd"), null);
});

test("a colour is the dark look at night and the light one otherwise", () => {
	assert.deepEqual(byPreset("#fff", "#000"), ["case", ["==", ["config", "lightPreset"], "night"], "#000", "#fff"]);
	assert.equal(byPreset("#fff", "#fff"), "#fff");
});

test("a zoom curve stays outermost, with the choice made in each stop", () => {
	const light = ["interpolate", ["linear"], ["zoom"], 5, "#aaa", 10, "#bbb"];
	const dark = ["interpolate", ["linear"], ["zoom"], 5, "#111", 10, "#bbb"];
	const merged = byPreset(light, dark);
	assert.deepEqual(merged.slice(0, 4), ["interpolate", ["linear"], ["zoom"], 5]);
	assert.equal(merged[4][0], "case");
	assert.equal(merged[6], "#bbb");
	// Curves over different zooms cannot be split: the day look is kept rather than an invalid expression.
	assert.deepEqual(byPreset(light, ["interpolate", ["linear"], ["zoom"], 6, "#111", 10, "#bbb"]), light);
});

test("plain arrays become literals inside the choice", () => {
	assert.deepEqual(byPreset([2, 1], [3, 1])[2], ["literal", [3, 1]]);
});

test("labels can be hidden under the fog, inside zoom curves too", () => {
	assert.deepEqual(hideable(), ["case", ["boolean", ["feature-state", "hide"], false], 0, 1]);
	const curve = hideable(["step", ["zoom"], 0, 8, 1]);
	assert.equal(curve[0], "step");
	assert.equal(curve[2][0], "case");
	assert.equal(curve[4][0], "case");
});

test("the offline map passes Mapbox's style validation and has Standard's slots, settings and featuresets", () => {
	const style = offlineBasemap();
	const errors = spec.validate(style);
	assert.deepEqual(errors.map(error => error.message), []);
	const ids = style.layers.map(layer => layer.id);
	for (const slot of ["bottom", "middle", "top"]) assert.ok(ids.includes(slot), `slot ${slot}`);
	assert.ok(ids.indexOf("middle") > ids.indexOf("roads_highway"), "the route goes over the roads");
	assert.ok(ids.indexOf("middle") < ids.indexOf("places_locality"), "and under the names");
	for (const name of ["poi", "place-labels"]) assert.ok(style.featuresets[name], `featureset ${name}`);
	assert.equal(style.featuresets.buildings, undefined, "merged buildings cannot be highlighted one at a time");
	for (const name of ["lightPreset", "showRoadLabels", "showPlaceLabels", "showPointOfInterestLabels"]) assert.ok(style.schema[name], `setting ${name}`);
	assert.ok(style.sources.protomaps.tiles[0].startsWith("bravamap://"));
	const world = ids.filter(id => id.startsWith("world_"));
	assert.ok(world.length >= 3, "the whole Earth's land and water for the globe");
	assert.ok(ids.indexOf(world.at(-1)) < ids.indexOf("earth"), "under New Zealand's own detail");
	assert.ok(style.glyphs.startsWith("bravamap://") && style.sprite.startsWith("bravamap://"), "no fonts or icons from the internet");
});

test("every name on the offline map can be switched off, as the map styles without names do", () => {
	const names = offlineBasemap().layers.filter(layer => layer.type === "symbol" && /place|label|road|poi/.test(layer.id));
	assert.ok(names.length > 5);
	for (const { id, filter } of names) assert.match(JSON.stringify(filter), /"config","show(Place|Road|PointOfInterest)Labels"/, id);
});

test("a map style can colour the offline names, and without one they keep their own", () => {
	const style = offlineBasemap(), of = id => JSON.stringify(style.layers.find(layer => layer.id === id).paint);
	for (const [id, setting] of [["roads_labels_minor", "offlineRoadLabels"], ["roads_labels_major", "offlineRoadLabels"], ["places_locality", "offlinePlaceLabels"], ["water_label_ocean", "offlineWaterLabels"]]) {
		assert.equal(style.schema[setting].default, "");
		assert.ok(of(id).includes(`["case",["==",["config","${setting}"],""],`), id);
		assert.ok(of(id).includes("offlineLabelHalo"), id);
	}
	assert.ok(!of("roads_shields").includes("offline"), "numbers are on a white plate");
});

test("the map's own style is just the basemap import, so it loads with no network", () => {
	const online = rootStyle(false, { lightPreset: "night" });
	assert.deepEqual(online.imports, [{ id: "basemap", url: "mapbox://styles/mapbox/standard", config: { lightPreset: "night" } }]);
	const offline = rootStyle(true, {}, offlineBasemap());
	assert.equal(offline.imports[0].url, "");
	assert.equal(offline.imports[0].data.name, "Brava offline");
	assert.deepEqual(spec.validate(offline).map(error => error.message), []);
});

test("which map to show", () => {
	const base = { setting: "auto", ready: true, reachable: true, answers: 1, current: false };
	assert.equal(wantOffline(base), false);
	assert.equal(wantOffline({ ...base, reachable: false }), true, "no Mapbox: offline");
	assert.equal(wantOffline({ ...base, reachable: false, ready: false }), false, "nothing downloaded: stay on Mapbox");
	assert.equal(wantOffline({ ...base, setting: "offline", reachable: null }), true);
	assert.equal(wantOffline({ ...base, current: true, answers: 1 }), true, "one answer is not enough to go back");
	assert.equal(wantOffline({ ...base, current: true, answers: 2 }), false);
});

test("only failed Mapbox requests count as lost signal", () => {
	assert.equal(networkFailure({ error: { status: 0, url: "https://api.mapbox.com/v4/x.vector.pbf", message: "Failed to fetch" } }), true);
	assert.equal(networkFailure({ error: { message: "Failed to fetch" } }), true);
	assert.equal(networkFailure({ error: { status: 404, url: "https://api.mapbox.com/x", message: "Not Found" } }), false);
	assert.equal(networkFailure({ error: { status: 0, url: "bravamap://fonts/a/0-255.pbf", message: "Failed to load" } }), false);
	assert.equal(networkFailure({ error: { message: "layer 'x' does not exist" } }), false);
});

test("spots passed offline are kept once each, and thinned rather than dropped on a long drive", () => {
	const list = { places: [], suburbs: [] };
	assert.equal(pending.queueSpot(list, "places", [172.6, -43.5]), true);
	assert.equal(pending.queueSpot(list, "places", [172.6001, -43.5001]), false, "next to one already waiting");
	assert.equal(pending.queueSpot(list, "suburbs", [172.6001, -43.5001]), true, "the lists are separate");
	for (let i = 1; i <= pending.PENDING_MAX + 5; i++) pending.queueSpot(list, "places", [172.6 + i * 0.01, -43.5]);
	assert.ok(list.places.length <= pending.PENDING_MAX);
	assert.deepEqual(list.places[0], [172.6, -43.5], "the first spot is still there");
	assert.equal(list.places.at(-1)[0], Number((172.6 + (pending.PENDING_MAX + 5) * 0.01).toFixed(5)), "and the latest");
});

test("the basemap failing to load is told apart from other errors", () => {
	assert.equal(basemapFailed({ style: { scope: "basemap", _loaded: false } }), true);
	assert.equal(basemapFailed({ style: { scope: "basemap", _loaded: true } }), false, "a loaded basemap missing a tile is not stuck");
	assert.equal(basemapFailed({ style: { scope: "", _loaded: false } }), false);
	assert.equal(basemapFailed({}), false);
});

test("label sizes are scaled up for the car's screen, zoom curves included", () => {
	assert.equal(scaled(10, 1.3), 13);
	assert.deepEqual(scaled(["interpolate", ["linear"], ["zoom"], 10, 10, 16, 20], 1.5), ["interpolate", ["linear"], ["zoom"], 10, 15, 16, 30]);
	assert.deepEqual(scaled(["get", "size"], 2), ["*", 2, ["get", "size"]]);
});
