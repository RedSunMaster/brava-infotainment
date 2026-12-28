// The circuit board map style: its layers by day and night on either map, the fading trail, patterns that tile, and the car.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";
import * as styleSpec from "mapbox-gl/dist/style-spec/index.cjs";

const src = join(dirname(fileURLToPath(import.meta.url)), "../src"), require = createRequire(import.meta.url);
const loaded = new Map(), providers = [];
function load(name) {
	if (loaded.has(name)) return loaded.get(name).exports;
	const module = { exports: {} };
	loaded.set(name, module);
	const js = ts.transpileModule(readFileSync(join(src, `${name}.ts`), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
	new Function("require", "module", "exports", js)(id => id.startsWith(".") ? load(join(dirname(name), id).replaceAll("\\", "/")) : id === "mapbox-gl" ? { __esModule: true, default: { addTileProvider: (...given) => providers.push(given) } } : require(id), module, module.exports);
	return module.exports;
}
const { circuit, circuitLayers, fade, trailEnd } = load("looks/circuit"), pictures = load("looks/circuitPictures"), car = load("looks/circuitCar"), { streetData } = load("lib/streetData"), { trail } = load("looks/lookData");
const { validate, expression } = styleSpec.default ?? styleSpec;

const scene = (offline, dark) => ({ offline, dark, period: dark ? "night" : "day", data: streetData(offline), picture: name => `p-${name}` });
const SCENES = [[false, false], [false, true], [true, false], [true, true]].map(([offline, dark]) => scene(offline, dark));

test("every layer is one Mapbox accepts, online and offline, by day and at night", () => {
	for (const now of SCENES) {
		const layers = circuitLayers(now), geojson = { type: "geojson", data: { type: "FeatureCollection", features: [] } }, tiles = { type: "vector", tiles: ["https://example.test/{z}/{x}/{y}"] };
		const errors = validate({ version: 8, glyphs: "https://example.test/{fontstack}/{range}.pbf", sprite: "https://example.test/sprite", sources: { streets: tiles, world: tiles, parts: tiles, trail: geojson, "trail-end": geojson }, layers });
		assert.deepEqual(errors.map(error => error.message), []);
		assert.equal(new Set(layers.map(layer => layer.id)).size, layers.length, "no id twice");
		assert.equal(layers[0].type, "background", "the board covers the basemap");
	}
});

test("nothing is lit by the map's own lights, and only pictures that exist are asked for", () => {
	const made = pictures.circuitPictures();
	for (const now of SCENES) for (const layer of circuitLayers(now)) {
		if (layer.type !== "symbol") assert.equal(layer.paint[`${layer.type}-emissive-strength`], 1, layer.id);
		else for (const part of ["icon-image", "text-field"]) if (layer.layout[part]) assert.equal(layer.paint[`${part.slice(0, 4)}-emissive-strength`], 1, layer.id);
		for (const [, name] of JSON.stringify(layer).matchAll(/"p-(\w+)"/g)) assert.ok(made[name], name);
	}
});

test("day and night differ in paint alone, and the metal is darker at night", () => {
	for (const offline of [false, true]) {
		const [day, night] = [false, true].map(dark => circuitLayers(scene(offline, dark)));
		assert.deepEqual(day.map(({ paint: _, ...rest }) => rest), night.map(({ paint: _, ...rest }) => rest));
		assert.notDeepEqual(day.find(({ id }) => id === "tracks").paint, night.find(({ id }) => id === "tracks").paint);
	}
});

test("a living street is a road on the downloaded map too, and few enough layers are drawn at once while driving", () => {
	for (const offline of [false, true]) {
		const layers = circuitLayers(scene(offline, false)), { filter } = layers.find(({ id }) => id === "tracks");
		const isRoad = (properties, type = 2) => expression.createExpression(filter).value.evaluate({ zoom: 14 }, { properties, type });
		if (offline) assert.ok(isRoad({ kind: "other", kind_detail: "living_street" }) && isRoad({ kind: "minor_road", kind_detail: "residential" }));
		assert.ok(!isRoad({ kind: "path", kind_detail: "footway", class: "path" }));
		for (const zoom of [15.3, 16.5]) assert.ok(layers.filter(layer => zoom >= (layer.minzoom ?? 0) && zoom < (layer.maxzoom ?? 24)).length <= 13);
	}
});

test("water shows from the globe down to the street on either map", () => {
	for (const offline of [false, true]) for (const zoom of [0, 3, 6.9, 7, 12, 18])
		assert.equal(circuitLayers(scene(offline, false)).filter(layer => /^water/.test(layer.id) && zoom >= (layer.minzoom ?? 0) && zoom < (layer.maxzoom ?? 24)).length, offline && zoom === 6.9 ? 2 : 1, `${offline} ${zoom}`);
});

test("the live track is brightest at the car and only gets darker further back", () => {
	const colourAt = (end, to, glow) => { const [r, g, b] = expression.createExpression(["to-rgba", fade(end, glow)]).value.evaluate({ zoom: 15 }, { properties: { to }, type: 2 }); return r + g + b; };
	for (const glow of [true, false]) {
		const back = [0, 200, 500, 1000, 1500, 3000, 4000, 9000, 20_000].map(metres => colourAt(30_000, 30_000 - metres, glow));
		for (let i = 1; i < back.length; i++) assert.ok(back[i] <= back[i - 1] + 1e-6, `${back}`);
		assert.ok(back[0] > back[6] * 1.4);
		assert.equal(colourAt(1000, 1400, glow), colourAt(1000, 1000, glow), "a stretch finished since the last change is as bright as can be");
	}
});

test("the fade is painted when a stretch is finished, no more than twice a second, and never without its layers", t => {
	let now = 10_000;
	t.mock.method(performance, "now", () => now);
	const painted = [], map = { getLayer: () => true, setPaintProperty: (id, key) => painted.push(`${id} ${key}`) };
	trail.clear();
	const drive = (from, metres, speed) => { for (let m = from; m < from + metres; m += 5) trail.add([172.6, -43.5 + m / 111_195], speed); };
	circuit.live(map);
	painted.length = 0;
	now += 1000;
	drive(0, 300, 12);
	circuit.live(map);
	assert.equal(trailEnd(), 0);
	assert.equal(painted.length, 0, "nothing is finished yet");
	drive(300, 300, 12);
	circuit.live(map);
	assert.ok(trailEnd() > 390);
	assert.deepEqual(painted, ["brava-circuit-trail line-color", "brava-circuit-trail line-border-color"]);
	circuit.live(map);
	now += 100;
	drive(600, 500, 12);
	circuit.live(map);
	assert.equal(painted.length, 2, "too soon");
	now += 500;
	circuit.live(map);
	assert.equal(painted.length, 4);
	now += 1000;
	drive(1100, 500, 12);
	circuit.live({ getLayer: () => undefined, setPaintProperty: () => assert.fail("the style is not on the map") });
	trail.clear();
});

/** As much of a map as the style asks for. */
function fakeMap(...there) {
	const layers = there.map(id => ({ id })), sources = {}, pictures = new Set(), flat = [{ id: "flat", type: "flat" }], map = {
		lights: flat, getLights: () => map.lights, setLights: next => { map.lights = next ?? flat; }, on: () => {}, getStyle: () => ({ layers, sources }), getLayer: id => layers.find(layer => layer.id === id), getSource: id => sources[id],
		addSource: (id, source) => { sources[id] = source; }, removeSource: id => { delete sources[id]; }, removeLayer: id => layers.splice(layers.findIndex(layer => layer.id === id), 1), setPaintProperty: () => {},
		addLayer: (layer, before) => { const at = layers.findIndex(({ id }) => id === before); layers.splice(at < 0 ? layers.length : at, 0, layer); }, hasImage: id => pictures.has(id), addImage: id => pictures.add(id), removeImage: id => pictures.delete(id), setConfigProperty: () => {}, getConfigProperty: () => undefined,
	};
	return Object.assign(map, { ids: () => layers.map(({ id }) => id), flat });
}

test("solids always have a light from one side: put on when there is none, put back when it is taken away, and nobody else's is touched", () => {
	const map = fakeMap(), theirs = [{ id: "sun", type: "directional" }, { id: "sky", type: "ambient" }];
	for (const offline of [true, false]) {
		circuit.apply(map, { offline, period: "day" });
		assert.deepEqual(map.lights.map(({ type }) => type).sort(), ["ambient", "directional"]);
		assert.ok(circuit.isOn(map));
		assert.equal(map.lights.find(({ type }) => type === "directional").properties["cast-shadows"], false);
		assert.deepEqual(validate({ version: 8, sources: {}, layers: [], lights: map.lights }).map(({ message }) => message), []);
		// The detail setting takes them all away (applyDetail), and the style is then asked for again (useMapStyle).
		map.setLights(null);
		assert.ok(!circuit.isOn(map));
		circuit.apply(map, { offline, period: "day" });
		assert.ok(circuit.isOn(map));
		circuit.remove(map);
		assert.equal(map.lights, map.flat);
	}
	map.lights = theirs;
	circuit.apply(map, { offline: false, period: "day" });
	assert.equal(map.lights, theirs);
	circuit.remove(map);
	assert.equal(map.lights, theirs);
});

test("the solid parts are over the traffic, which they hide like the street it is on, and under the route", () => {
	const { applyTraffic } = load("lib/mapStyle"), wanted = ["brava-circuit-tracks", "brava-traffic", "brava-circuit-parts", "brava-circuit-print", "brava-night", "route-casing", "route"];
	for (const first of [["brava-traffic", "brava-night", "route-casing", "route"], ["brava-night", "route-casing", "route"]]) {
		const map = fakeMap(...first);
		circuit.apply(map, { offline: false, period: "day" });
		applyTraffic(map);
		circuit.apply(map, { offline: false, period: "day" });
		assert.deepEqual(map.ids().filter(id => wanted.includes(id)), wanted);
		assert.equal(map.ids().indexOf("brava-traffic") + 1, map.ids().indexOf("brava-circuit-parts"));
		circuit.remove(map);
		assert.ok(!map.ids().some(id => /circuit/.test(id)));
	}
});

test("a pattern goes on over its edge as if there were none", () => {
	const across = new pictures.Board(20, 20, true, [0, 0, 0]);
	across.track([[-6, 10], [6, 10]], 6, [255, 255, 255]);
	const at = (x, y) => across.data[(y * 20 + x) * 4];
	assert.equal(at(19, 10), 255);
	assert.equal(at(0, 10), 255);
	assert.equal(at(10, 10), 0);
	// The step over the edge is no bigger than the steps inside.
	for (const name of ["ground", "pour", "plane", "deep"]) {
		const { width, height, data } = pictures.circuitPictures()[name].data, green = (x, y) => data[((y % height) * width + (x % width)) * 4 + 1];
		const step = x => { let most = 0; for (let y = 0; y < height; y++) most = Math.max(most, Math.abs(green(x, y) - green(x + 1, y))); return most; };
		const inside = Math.max(...Array.from({ length: width - 1 }, (_, x) => step(x)));
		assert.ok(step(width - 1) <= inside, name);
		for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 255, `${name} is solid`);
	}
});

test("tracks side by side keep their distance round a bend", () => {
	const path = [[0, 0], [100, 0], [160, 60], [260, 60]], next = pictures.beside(path, 10);
	assert.deepEqual(next[0], [0, 10]);
	for (let i = 1; i < path.length; i++) {
		const [ax, ay] = path[i - 1], [bx, by] = path[i], long = Math.hypot(bx - ax, by - ay);
		for (const [x, y] of [next[i - 1], next[i]]) assert.ok(Math.abs(Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / long - 10) < 1e-6);
	}
});

test("the bolt is longer and throws more arcs the faster it goes, and there is none when parked", () => {
	assert.equal(car.boltLength(0), 0);
	assert.equal(car.arcCount(0), 0);
	for (const [slow, fast] of [[3, 13], [13, 30]]) { assert.ok(car.boltLength(fast) > car.boltLength(slow)); assert.ok(car.arcCount(fast) > car.arcCount(slow)); }
	assert.equal(car.boltLength(90), car.boltLength(30));
	const line = car.crooked([0, 1, 0], [0, 0, -6], 1, 6, () => 1);
	assert.deepEqual([line[0], line[5]], [[0, 1, 0], [0, 0, -6]]);
	assert.ok(line.slice(1, -1).every(([x], i) => Math.abs(Math.abs(x) - 1) < 1e-9 && Math.sign(x) === (i % 2 ? -1 : 1) * Math.sign(line[1][0])), "it goes from side to side");
});

/** The electricity: the one mesh with a strength for every corner. */
const ribbonsOf = model => model.group.children.map(child => child.geometry).find(geometry => geometry.attributes.power);
function shown(model, only = () => true) {
	const { position, power, heat } = ribbonsOf(model).attributes, out = [];
	for (let i = 0; i < power.count; i++) if (power.getX(i) > 0 && only(heat.getX(i))) out.push([position.getX(i), position.getY(i), position.getZ(i)]);
	return out;
}
test("it stays inside its canvas, points forwards, and only hard braking throws sparks", () => {
	const model = circuit.createCar(), spark = heat => heat === 2, { min, max } = model.bounds;
	const run = (seconds, speed, accel, each = () => {}) => { for (let t = 0; t < seconds; t += 1 / 60) { model.update(1 / 60, speed, { accel, turn: 0, onScreen: 0 }); each(); } };
	const inside = () => { for (const [x, y, z] of shown(model)) assert.ok(x >= min.x && x <= max.x && y >= min.y && y <= max.y && z >= min.z && z <= max.z, `${[x, y, z]}`); };
	for (const [speed, accel] of [[0, 0], [5, 2.5], [13, 0], [40, 2.5], [13, -2.5]]) run(2, speed, accel, () => { inside(); assert.equal(shown(model, spark).length, 0); });
	let sparks = 0;
	run(2, 13, car.HARD_BRAKING - 1, () => { inside(); sparks = Math.max(sparks, shown(model, spark).length); });
	assert.ok(sparks > 0);
	run(1.5, 13, 0);
	assert.equal(shown(model, spark).length, 0, "they burn out");
	const nose = model.group.children.filter(child => child.geometry.attributes.color).map(({ geometry }) => { geometry.computeBoundingBox(); return geometry.boundingBox; });
	assert.ok(nose.every(box => box.max.z > 4 && box.max.z > -box.min.z), "the nose is at the front");
	model.dispose();
});
test("parked, it is quiet most of the time", () => {
	const model = circuit.createCar();
	let quiet = 0, busy = 0;
	for (let i = 0; i < 1800; i++) { model.update(1 / 30, 0, { accel: 0, turn: 0, onScreen: 0 }); if (shown(model).length) busy++; else quiet++; }
	assert.ok(busy > 0 && quiet > 0, `${busy} ${quiet}`);
	assert.ok(busy < 1300, `${busy}`);
	model.dispose();
});
