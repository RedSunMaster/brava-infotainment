// Changing map style as the app does it: each change is put on once, however many events Mapbox sends meanwhile, and its light goes on with it.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const src = join(dirname(fileURLToPath(import.meta.url)), "../src"), require = createRequire(import.meta.url);

/** Just enough of React for one hook: what it remembers, and its effects, run again when what they depend on changes. */
const hooks = { kept: [], at: 0, due: [] };
const react = {
	useRef: first => hooks.kept[hooks.at] ? hooks.kept[hooks.at++] : (hooks.kept[hooks.at++] = { current: first }),
	useEffect(run, needs) {
		const old = hooks.kept[hooks.at], slot = hooks.at++;
		if (old && needs.every((need, i) => Object.is(need, old.needs[i]))) return;
		hooks.due.push(() => { old?.stop?.(); hooks.kept[slot] = { needs, stop: run() }; });
	},
};
const stubs = { react, "mapbox-gl": { __esModule: true, default: { addTileProvider() {} } }, ThemeContext: { useThemeMode: () => ({ forced: false, position: [172.6, -43.5] }) } };
const loaded = new Map();
function load(name) {
	if (stubs[name]) return stubs[name];
	if (loaded.has(name)) return loaded.get(name).exports;
	const module = { exports: {} };
	loaded.set(name, module);
	const file = [".ts", ".tsx"].map(end => join(src, name + end)).find(existsSync);
	const js = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
	new Function("require", "module", "exports", js)(id => id.startsWith(".") ? load(join(dirname(name), id).replaceAll("\\", "/")) : stubs[id] ?? require(id), module, module.exports);
	return module.exports;
}
globalThis.window = new EventTarget();
const { useMapStyle } = load("hooks/useMapStyle"), { MAP_SOURCE_EVENT } = load("lib/mapSource"), source = load("lib/mapSource"), mapStyle = load("lib/mapStyle"), { nextDrawing } = load("lib/mapLooks");

/** A map that says "styledata" from within every picture added or taken away, as Mapbox does. `loaded`: whether it has all it was loading. */
function mapDouble() {
	const layers = [], sources = {}, images = new Set(), listeners = {}, config = {}, count = { added: 0, removed: 0, settings: 0 };
	const at = id => layers.findIndex(layer => layer.id === id), fire = type => (listeners[type] ?? []).slice().forEach(run => run());
	return {
		layers, images, config, count, fire, loaded: true,
		isStyleLoaded() { return this.loaded; },
		on: (type, run) => { (listeners[type] ??= []).push(run); }, off: (type, run) => { listeners[type] = (listeners[type] ?? []).filter(other => other !== run); },
		setConfigProperty: (_import, key, value) => { config[key] = value; count.settings++; }, getConfigProperty: (_import, key) => config[key] ?? null,
		getStyle: () => ({ layers: [...layers], sources: { ...sources } }),
		getLayer: id => layers[at(id)], getSource: id => sources[id], hasImage: id => images.has(id),
		addSource: (id, value) => { sources[id] = value; }, removeSource: id => { delete sources[id]; },
		addLayer: (layer, before) => { assert.ok(at(layer.id) < 0, layer.id); layers.splice(before ? at(before) : layers.length, 0, layer); }, removeLayer: id => { layers.splice(at(id), 1); },
		addImage: id => { images.add(id); count.added++; fire("styledata"); }, removeImage: id => { images.delete(id); count.removed++; fire("styledata"); },
		getCanvas: () => ({ style: {}, parentElement: null }), getZoom: () => 16, getCenter: () => ({ lat: -43.5, lng: 172.6 }), triggerRepaint() {}, setPaintProperty() {}, setLayoutProperty() {}, setFog() {}, setRain() {}, setSnow() {},
	};
}
function app(map) {
	Object.assign(hooks, { kept: [], at: 0, due: [] });
	const ref = { current: map };
	return (look, period = "day") => {
		hooks.at = 0;
		useMapStyle(ref, true, period, null, "auto", undefined, look);
		for (const run of hooks.due.splice(0)) run();
	};
}

test("a style is put on, swapped to the other map and taken off once each, not once for every picture", () => {
	for (const look of ["stitched", "rug", "lava"]) {
		const map = mapDouble(), show = app(map);
		show("default");
		show(look);
		const pictures = map.images.size, settings = map.count.settings;
		assert.ok(pictures > 5, `${look}: ${pictures} pictures`);
		assert.deepEqual([map.count.added, map.count.removed], [pictures, 0], look);
		assert.ok(settings < 80, `${look}: ${settings} settings written`);
		// The signal goes: the same style, from the downloaded map.
		const was = source.offlineMapShown;
		source.offlineMapShown = () => true;
		window.dispatchEvent(new Event(MAP_SOURCE_EVENT));
		assert.deepEqual([map.count.added, map.count.removed, map.images.size], [2 * pictures, pictures, pictures], `${look}, swapped`);
		assert.ok(map.layers.some(layer => layer.id.startsWith(`brava-${look}-`)));
		show("default");
		source.offlineMapShown = was;
		assert.deepEqual([map.count.added, map.count.removed, map.images.size, map.layers.filter(layer => layer.id.startsWith("brava-")).length], [2 * pictures, 2 * pictures, 0, 0], `${look}, taken off`);
	}
});

test("a style's light goes on with it while the map is still loading, at the start and when night falls", () => {
	const dark = mapDouble();
	dark.loaded = false;
	app(dark)("sea");
	assert.equal(dark.config.lightPreset, "night", "a dark style by day");
	const map = mapDouble(), show = app(map);
	map.loaded = false;
	show("rug", "dusk");
	assert.equal(map.config.lightPreset, "day");
	show("rug", "night");
	assert.equal(map.config.lightPreset, "night");
	show("default");
});

test("the detail setting takes the map's lights away without Mapbox saying so, and the solid parts have theirs back at once", () => {
	const map = Object.assign(mapDouble(), { lights: [{ id: "flat", type: "flat" }] }), show = app(map), from = () => map.lights.map(({ type }) => type);
	Object.assign(map, { getLights: () => map.lights, setLights: next => { map.lights = next ?? [{ id: "flat", type: "flat" }]; } });
	show("circuit");
	assert.ok(from().includes("directional"));
	assert.ok(mapStyle.applyDetail(map, true));
	assert.ok(from().includes("directional"), "with the style on");
	show("default");
	assert.deepEqual(from(), ["flat"], "taken off with the style");
	mapStyle.applyDetail(map, true);
	assert.deepEqual(from(), ["flat"], "and not put on for another");
});

test("the route goes by the style's ground, which is dark at night only, and is told when that changes", () => {
	const { rug } = load("lib/mapLooks").LOOK_INFO, normal = load("lib/mapLooks").LOOK_INFO.default;
	mapStyle.setMapLook("default", "day");
	assert.deepEqual([mapStyle.routeColour(false), mapStyle.routeColour(true)], normal.route);
	assert.equal(mapStyle.setMapLook("rug", "dusk"), true);
	assert.equal(mapStyle.routeColour(true), rug.route[0], "a dark interface at dusk or in fog, on a day map");
	assert.equal(mapStyle.setMapLook("rug", "dusk"), false);
	assert.equal(mapStyle.setMapLook("rug", "night"), true);
	assert.equal(mapStyle.routeColour(true), rug.route[1]);
	mapStyle.setMapLook("default", "day");
});

test("the globe's night side goes beneath a route that was there first", () => {
	const has = ids => ({ getLayer: id => ids.includes(id) });
	assert.equal(nextDrawing(has(["brava-traffic", "brava-clouds", "route-casing", "route"]), "brava-night"), "route-casing");
	assert.equal(nextDrawing(has(["brava-clouds"]), "brava-night"), undefined);
});

test("a pattern that changes with the zoom is worked out for each tile, so a far one never shows another's picture", () => {
	const { expression } = require("mapbox-gl/dist/style-spec/index.cjs"), { streetData } = load("lib/streetData");
	for (const [name, id, below, above] of [["lava", "molten", 12.5, 13.5], ["circuit", "water", 6.5, 7.5]]) {
		const layers = ((look = load(`looks/${name}`)) => (look.layers ?? look.circuitLayers))()({ offline: false, period: "day", dark: false, data: streetData(false), picture: picture => picture });
		const pattern = layers.find(layer => layer.id === id).paint["fill-pattern"];
		const made = expression.createPropertyExpression(pattern, { type: "resolvedImage", "property-type": "data-driven", expression: { interpolated: false, parameters: ["zoom", "feature"] } });
		assert.equal(made.result, "success", JSON.stringify(made.value));
		assert.equal(made.value.kind, "composite", name);
		const at = zoom => String(made.value.evaluate({ zoom }, { type: 3, properties: {} }));
		assert.notEqual(at(below), at(above));
	}
});
