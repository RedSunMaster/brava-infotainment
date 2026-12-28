// The play rug map style: its layers by day and night on both maps, pictures that repeat with no seams, and the toy car.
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
const rug = load("looks/rug"), art = load("looks/rugArt"), car = load("looks/rugCar"), { rugInfo } = load("looks/rugInfo"), { streetData } = load("lib/streetData");
const THREE = require("three"), { validate, expression } = require("mapbox-gl/dist/style-spec/index.cjs");

const pictures = art.rugPictures();
const layersOf = (offline, dark) => rug.layers({ offline, dark, period: dark ? "night" : "day", data: streetData(offline), picture: name => name });
const all = [false, true].flatMap(offline => [false, true].map(dark => ({ offline, dark, layers: layersOf(offline, dark) })));
const brightness = hex => art.rgb(hex).reduce((sum, part) => sum + part, 0);

test("every layer is one Mapbox takes, online and offline, by day and at night", () => {
	for (const { offline, layers } of all) {
		const { sources } = streetData(offline), real = { streets: streetData(offline).source, world: streetData(offline).world };
		const wrong = validate({ version: 8, glyphs: "https://x/{fontstack}/{range}.pbf", sources, layers: layers.map(layer => layer.source ? { ...layer, source: real[layer.source] } : layer) });
		assert.deepEqual(wrong.map(error => error.message), []);
		assert.equal(new Set(layers.map(layer => layer.id)).size, layers.length, "each has its own name");
		for (let zoom = 0; zoom < 22; zoom++) assert.ok(layers.filter(({ type, minzoom = 0, maxzoom = 24 }) => type !== "symbol" && zoom >= minzoom && zoom < maxzoom).length <= 14);
	}
});

test("night changes paint only, as the rest cannot change while the style is on", () => {
	for (const offline of [false, true]) {
		const [day, night] = [false, true].map(dark => layersOf(offline, dark).map(({ paint, ...rest }) => rest));
		assert.deepEqual(day, night);
	}
});

test("the rug covers the whole map, its pile lies over the print, and nothing is lit by the map", () => {
	for (const { layers } of all) {
		assert.equal(layers[0].type, "background");
		assert.equal(layers[0].minzoom, undefined);
		const ids = layers.map(layer => layer.id), at = id => ids.indexOf(id);
		assert.ok(at("water") < at("roads") && at("houses") < at("edges") && at("edges") < at("roads") && at("roads") < at("dashes") && at("dashes") < at("pile"));
		for (const layer of layers) assert.ok(Object.entries(layer.paint).some(([key, value]) => key.endsWith("emissive-strength") && value === 1), layer.id);
	}
});

test("water shows from the globe down to the street on both maps", () => {
	for (const { offline, layers } of all) {
		const water = layers.filter(layer => /^water/.test(layer.id));
		for (let zoom = 0; zoom < 22; zoom += 0.5) assert.equal(water.filter(({ minzoom = 0, maxzoom = 24 }) => zoom >= minzoom && zoom < maxzoom).length, offline && zoom >= 3.5 && zoom < 7 ? 2 : 1, `${offline} zoom ${zoom}`);
	}
});

test("every picture asked for exists, and has the size it says", () => {
	const names = new Set(Object.keys(pictures));
	const strings = value => Array.isArray(value) ? value.flatMap(strings) : typeof value === "string" ? [value] : [];
	for (const { layers } of all) for (const { id, paint, layout = {} } of layers) for (const value of [paint["fill-pattern"], paint["line-pattern"], paint["background-pattern"], layout["icon-image"]]) {
		if (value === undefined) continue;
		const wanted = strings(typeof value === "string" ? value : value.filter((part, i) => i > 0 && (i % 2 === 0 || i === value.length - 1)));
		assert.ok(wanted.length > 0 && wanted.every(name => names.has(name)), `${id}: ${wanted}`);
	}
	for (const { data } of Object.values(pictures)) assert.equal(data.data.length, data.width * data.height * 4);
});

test("patterns repeat with no seam: the step over an edge is like any other", () => {
	for (const name of ["pile", "park", "wood", "water", "park-night", "wood-night", "water-night"]) {
		const { width, height, data } = pictures[name].data;
		const shade = (x, y) => { const i = (y * width + x) * 4; return (data[i] + data[i + 1] + data[i + 2]) * (data[i + 3] / 255); };
		const across = x => { let sum = 0; for (let y = 0; y < height; y++) sum += Math.abs(shade(x, y) - shade((x + 1) % width, y)); return sum / height; };
		const down = y => { let sum = 0; for (let x = 0; x < width; x++) sum += Math.abs(shade(x, y) - shade(x, (y + 1) % height)); return sum / width; };
		const most = (step, size) => Math.max(...Array.from({ length: size - 1 }, (_, i) => step(i)));
		assert.ok(across(width - 1) <= most(across, width) + 1e-9, `${name} across`);
		assert.ok(down(height - 1) <= most(down, height) + 1e-9, `${name} down`);
	}
});

test("the pile is see-through and the grounds are solid", () => {
	const alphas = name => pictures[name].data.data.filter((_, i) => i % 4 === 3);
	assert.ok(Math.max(...alphas("pile")) < 180);
	for (const name of ["park", "wood", "water", "houses-16", "yard", "field"]) assert.ok(alphas(name).every(alpha => alpha === 255), name);
});

test("at night everything is dimmer, and the roads still stand out from the ground", () => {
	const day = art.inks(false), night = art.inks(true);
	for (const ink of Object.keys(day)) if (ink !== "houses") assert.ok(brightness(night[ink]) < brightness(day[ink]) * 0.85, ink);
	for (const [i, house] of night.houses.entries()) assert.ok(brightness(house) < brightness(day.houses[i]) * 0.6);
	assert.ok(brightness(night.road) > brightness(night.ground) * 1.3);
	assert.ok(brightness(night.edge) > brightness(night.road) * 1.4);
});

test("roads are wider than real, the bigger the wider, and never thinner as you come closer", () => {
	const roads = layersOf(false, false).find(layer => layer.id === "roads"), edges = layersOf(false, false).find(layer => layer.id === "edges");
	const width = (layer, kind, zoom, type = kind) => { const made = expression.createExpression(layer.paint["line-width"]); assert.equal(made.result, "success"); return made.value.evaluate({ zoom }, { properties: { class: kind, type } }); };
	const kinds = [...rug.LINED, "street", "service"];
	for (const zoom of [6, 8, 10, 13, 16.5, 18]) kinds.slice(1).forEach((kind, i) => assert.ok(width(roads, kind, zoom) < width(roads, kinds[i], zoom), `${kind} at ${zoom}`));
	for (const kind of kinds) for (let zoom = 5; zoom < 20; zoom += 0.5) {
		assert.ok(width(roads, kind, zoom + 0.5) >= width(roads, kind, zoom), `${kind} at ${zoom}`);
		assert.ok(width(edges, kind, zoom) > width(roads, kind, zoom), `${kind} has its edge at ${zoom}`);
	}
	// Pixels to a metre at zoom 17 are 73.3 / 32: a real street is about 8 m.
	assert.ok(width(roads, "street", 17) > 8 * 73.3 / 32);
	assert.ok(width(roads, "service", 17, "service:parking_aisle") < width(roads, "service", 17));
});

test("the toy car is the size of the others, sits on the ground and is quick to draw", () => {
	const toy = car.createToyCar(), size = new THREE.Box3().setFromObject(toy.group);
	const [wide, high, long] = size.getSize(new THREE.Vector3()).toArray();
	assert.ok(wide > 5.5 && wide < 9 && long > 8 && long < 11.5 && high < 5, `${wide} ${high} ${long}`);
	assert.ok(size.min.y > -0.1);
	let triangles = 0;
	toy.group.traverse(mesh => {
		if (!mesh.isMesh) return;
		const at = mesh.geometry.getAttribute("position");
		triangles += at.count / 3;
		assert.ok([...at.array].every(Number.isFinite));
	});
	assert.ok(triangles < 2500, `${triangles} triangles`);
	toy.dispose();
});

test("the wheels turn while it drives and rest when it is parked", () => {
	const toy = car.createToyCar(), wheels = [];
	toy.group.traverse(one => { if (one.isMesh && one.position.x !== 0) wheels.push(one); });
	assert.equal(wheels.length, 4);
	const still = { accel: 0, turn: 0, onScreen: 0 };
	toy.update(0.1, 0, still);
	const parked = wheels[0].rotation.x;
	toy.update(0.1, 0.3, still);
	assert.equal(wheels[0].rotation.x, parked);
	toy.update(0.1, 13, still);
	assert.ok(wheels.every(wheel => wheel.rotation.x > parked), "forwards");
	toy.dispose();
	assert.ok(car.spinOf(5) < car.spinOf(25));
	// A tread block passes 6 times a turn: at 30 pictures a second it has to move less than half of one each time.
	assert.ok(car.spinOf(60) / 30 < Math.PI / 6);
});

test("it tips out of a turn, dips its nose when braking, and is still when parked but for a bump now and then", () => {
	const calm = { accel: 0, turn: 0 };
	assert.ok(car.poseOf(0, 13, { accel: 0, turn: 30 }, 0).roll < -0.1, "to the left in a right turn");
	assert.ok(car.poseOf(0, 13, { accel: 0, turn: -30 }, 0).roll > 0.1);
	assert.ok(car.poseOf(0, 13, { accel: -4, turn: 0 }, 0).pitch > 0.05);
	for (let way = 0; way < 60; way += 0.37) { const { lift, roll, pitch } = car.poseOf(way, 30, calm, 0); assert.ok(lift >= 0 && lift < 0.15 && Math.abs(roll) < 0.05 && Math.abs(pitch) < 0.03); }
	for (const still of [0, 1, 3, 6.9]) assert.deepEqual(Object.values(car.poseOf(5, 0, calm, still)).map(Math.abs), [0, 0, 0]);
	assert.ok(car.poseOf(5, 0, calm, 7.1).lift > 0.01);
	assert.ok(car.poseOf(5, 0, calm, 11).lift < 0.001);
});

test("the route is unlike every colour on the rug", () => {
	const apart = (a, b) => Math.hypot(...art.rgb(a).map((part, i) => part - art.rgb(b)[i]));
	for (const [dark, route] of rugInfo.route.entries()) { const { houses, ...inks } = art.inks(!!dark); for (const ink of [...Object.values(inks), ...houses]) assert.ok(apart(route, ink) > 75, `${route} and ${ink}`); }
});
