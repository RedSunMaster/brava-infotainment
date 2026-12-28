// The circuit board's buildings as parts: which part a building becomes, shapes cut in two, buildings a tile's edge runs through, and the program Mapbox's workers are given.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";
import * as styleSpec from "mapbox-gl/dist/style-spec/index.cjs";

const { expression: { createPropertyExpression } } = styleSpec.default ?? styleSpec;
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
/** Compiled for the browser the app is built for, not for Node: what TypeScript adds for an older target is what could break the worker's program. */
const { config } = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile), { target } = ts.convertCompilerOptionsFromJson(config.compilerOptions, root).options;
function compile(name, stand = {}) {
	const js = ts.transpileModule(readFileSync(join(root, "src", `${name}.ts`), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target, esModuleInterop: true } }).outputText;
	const module = { exports: {} };
	new Function("require", "module", "exports", js)(id => stand[id] ?? (id.startsWith(".") ? compile(join(dirname(name), id).replaceAll("\\", "/"), stand) : require(id)), module, module.exports);
	return module.exports;
}
const { partsProgram, partsWorker } = compile("looks/circuitParts"), { maker, decode, encode, partOf, slice } = partsWorker();
const E = 4096, AT = { z: 16, x: 64192, y: 41238 }; // Christchurch
/** Metres for each 4096th of the tile. */
const UNIT = 40_075_017 / Math.cosh(Math.PI * (1 - (2 * (AT.y + 0.5)) / 2 ** AT.z)) / 2 ** AT.z / E;

// ── A small writer of street tiles ───────────────────────────────────────────
const varint = n => { const out = []; while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); } return [...out, n]; };
const field = (number, bytes) => [...varint(number * 8 + 2), ...varint(bytes.length), ...bytes], utf8 = text => [...new TextEncoder().encode(text)], zigzag = n => varint(n < 0 ? -n * 2 - 1 : n * 2);
/** `layers`: for each name its features, as { id, rings, tags }. Rings go clockwise on the screen, holes the other way. */
function street(layers) {
	return new Uint8Array(Object.entries(layers).flatMap(([name, features]) => {
		const keys = [], values = [], index = (list, value) => { const i = list.indexOf(value); return i < 0 ? list.push(value) - 1 : i; };
		const written = features.flatMap(({ id = 0, rings, tags = {} }) => {
			let x = 0, y = 0;
			const shape = rings.flatMap(ring => [...ring.flatMap(([px, py], i) => { const step = [...(i === 0 ? varint(9) : i === 1 ? varint((ring.length - 1) * 8 + 2) : []), ...zigzag(px - x), ...zigzag(py - y)]; x = px; y = py; return step; }), 15]);
			return field(2, [8, ...varint(id), ...field(2, Object.entries(tags).flatMap(([key, value]) => [...varint(index(keys, key)), ...varint(index(values, value))])), 24, 3, ...field(4, shape)]);
		});
		return field(3, [...field(1, utf8(name)), 120, 2, ...written, ...keys.flatMap(key => field(3, utf8(key))), ...values.flatMap(value => field(4, typeof value === "string" ? field(1, utf8(value)) : [40, ...varint(value)])), 40, ...varint(E)]);
	})).buffer;
}
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
/** A box so many metres long and wide, its corner at a place in the tile. */
const metres = (x, y, long, wide) => box(x, y, Math.round(x + long / UNIT), Math.round(y + wide / UNIT));
const only = tile => at => Promise.resolve(at.x === AT.x && at.y === AT.y && at.z === AT.z ? tile : null);
const one = async (rings, tags = {}, land, id = 7) => {
	const made = maker(only(street({ building: [{ id, rings, tags }], ...(land ? { landuse: [{ rings: [box(0, 0, E, E)], tags: { class: land } }] } : {}) })), false);
	const parts = await made.parts(AT);
	return { part: (await made.buildings(AT))[0].part, parts, faces: parts.filter(({ layer }) => layer === "face").map(({ tags: { c } }) => c), legs: parts.filter(({ tags: { c } }) => c === "leg" || c === "pad"), print: parts.filter(({ layer }) => layer === "print") };
};

const ring = shape => Math.abs(shape.reduce((sum, [x, y], i) => { const [a, b] = shape[(i + 1) % shape.length]; return sum + x * b - a * y; }, 0) / 2);
const area = shape => ring(shape[0]) - shape.slice(1).reduce((sum, hole) => sum + ring(hole), 0);

test("the program for the workers stands on its own", async () => {
	const program = partsProgram(), { default: Provider } = await import(`data:text/javascript,${encodeURIComponent(program)}`);
	assert.equal(typeof Provider, "function");
	// Nothing TypeScript or webpack keeps outside the function.
	assert.doesNotMatch(program, /\b__\w+|_webpack_|circuitParts_/);
	const asked = [], tile = street({ building: [{ id: 7, rings: [metres(1000, 1000, 16, 10)], tags: { type: "house" } }] }), real = globalThis.fetch;
	globalThis.fetch = async url => { asked.push(url); return url.includes(`/${AT.z}/${AT.x}/${AT.y}.`) ? new Response(tile) : new Response(null, { status: 404 }); };
	try {
		const provider = new Provider({ offline: false, street: "mapbox://tiles/a/{z}/{x}/{y}.pbf" }), url = `https://tiles.example.test/a/${AT.z}/${AT.x}/${AT.y}.pbf?key=1`;
		assert.deepEqual(await provider.load(), { tiles: ["mapbox://tiles/a/{z}/{x}/{y}.pbf"], minzoom: 15, maxzoom: 16 });
		const { data } = await provider.loadTile(AT, { request: { url } });
		assert.deepEqual(asked, [url], "the address the map itself uses, and no neighbour that is not needed");
		assert.ok(data instanceof ArrayBuffer && data.byteLength > 100);
		assert.equal((await provider.loadTile({ ...AT, x: AT.x + 5 }, { request: { url: url.replace(AT.x, AT.x + 5) } })).data, null, "a tile there is none of is empty, not an error");
	} finally { globalThis.fetch = real; }
});

test("Mapbox still takes such a program, and without one the buildings stay plain chips", t => {
	assert.match(readFileSync(require.resolve("mapbox-gl/dist/mapbox-gl.js"), "utf8"), /addTileProvider/);
	const at = { offline: false, dark: false, period: "day", picture: name => `p-${name}` }, said = t.mock.method(console, "warn", () => {});
	const styleWith = addTileProvider => { const { circuitLayers } = compile("looks/circuit", { "mapbox-gl": { __esModule: true, default: { addTileProvider } } }), scene = { ...at, data: compile("lib/streetData").streetData(false) }; return { layers: circuitLayers(scene) }; };
	const { layers: plain } = styleWith(() => { throw new Error("not here"); });
	assert.equal(said.mock.callCount() > 0, true);
	assert.ok(!plain.some(({ source }) => source === "parts"));
	assert.equal(plain.find(({ id }) => id === "chips").maxzoom, undefined, "the chips go on to the closest zoom");
	const { layers } = styleWith(() => {});
	assert.deepEqual(layers.filter(({ source }) => source === "parts").map(({ id }) => id), ["shade", "parts", "print"]);
	const solid = layers.find(({ id }) => id === "parts"), scale = createPropertyExpression(solid.paint["fill-extrusion-vertical-scale"], { type: "number", "property-type": "data-constant", expression: { interpolated: true, parameters: ["zoom"] } }).value;
	assert.equal(solid.type, "fill-extrusion");
	assert.deepEqual([solid.paint["fill-extrusion-base"], solid.paint["fill-extrusion-height"], layers.find(({ id }) => id === "print").paint["symbol-z-offset"]], [["get", "b"], ["get", "h"], ["get", "z"]]);
	assert.equal(solid.paint["fill-extrusion-opacity"], undefined, "see-through solids are drawn twice");
	assert.ok(scale.evaluate({ zoom: 15 }) > 0.2 && scale.evaluate({ zoom: 15.5 }) > scale.evaluate({ zoom: 15 }));
	assert.equal(scale.evaluate({ zoom: layers.find(({ id }) => id === "print").minzoom }), 1, "print lies on tops that stand at their full height");
	const order = id => layers.findIndex(layer => layer.id === id);
	assert.ok(order("shade") < order("tracks") && order("tracks") < order("trail") && order("trail") < order("parts"), "a part hides the road behind it");
	assert.ok(layers.find(({ id }) => id === "chips").maxzoom > layers.find(({ id }) => id === "parts").minzoom, "one fades into the other");
});

test("what a building is decides its part, and its size when nothing else is known", () => {
	const of = (given, offline = false) => { const { long = 15, short = 10, ...rest } = given; return partOf({ kind: "building", zone: "", metres: 0, area: long * short, long, short, fill: 1, round: false, offline, ...rest }); };
	assert.equal(of({}), "house");
	assert.equal(of({ kind: "house", metres: 30, long: 20, short: 15 }), "house", "a house is never a processor");
	assert.equal(of({ kind: "garage", long: 6, short: 4 }), "small");
	assert.equal(of({ kind: "retail", long: 30, short: 20 }), "chip");
	assert.equal(of({ kind: "office", metres: 40, long: 30, short: 25 }), "processor");
	assert.equal(of({ kind: "church", metres: 40, long: 30, short: 25 }), "chip", "a spire makes no processor");
	assert.equal(of({ kind: "warehouse", long: 60, short: 40 }), "shield");
	assert.equal(of({ zone: "works", long: 60, short: 40 }), "shield");
	assert.equal(of({ kind: "hospital", metres: 40, long: 60, short: 40 }), "gold");
	assert.equal(of({ zone: "campus", long: 30, short: 20 }), "gold");
	assert.equal(of({ round: true }), "can");
	assert.equal(of({ long: 60, short: 9 }), "chip", "a long row of flats is no resistor");
	// The download knows little more than the shape.
	assert.equal(of({}, true), "house");
	assert.equal(of({ metres: 40, long: 30, short: 25 }, true), "processor");
	assert.equal(of({ zone: "works", long: 60, short: 40 }, true), "shield");
	assert.equal(of({ zone: "campus", long: 30, short: 20 }, true), "gold");
	assert.equal(of({ round: true }, true), "can");
});

/** The same building again under other numbers, until it is the part wanted. */
const until = async (part, ...building) => { for (let id = 1; id < 600; id++) { const made = await one(building[0], building[1], building[2], id); if (made.part === part) return made; } assert.fail(`never a ${part}`); };
const round = metresWide => Array.from({ length: 24 }, (_, i) => [2000 + Math.round(metresWide / 2 / UNIT * Math.cos(i * Math.PI / 12)), 2000 + Math.round(metresWide / 2 / UNIT * Math.sin(i * Math.PI / 12))]);
const HOME = [metres(1000, 1000, 14, 10)], LONG_HOME = [metres(1000, 1000, 20, 11)], SHOP = [metres(1000, 1000, 40, 20)], ROW = [metres(1000, 1000, 40, 12)], HALL = [metres(1000, 1000, 80, 40)], TOWER = [metres(1000, 1000, 40, 36)], TANK = [round(16)];

const within = (rings, x, y) => { let inside = false; for (const ring of rings) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if ((ring[i + 1] > y) !== (ring[j + 1] > y) && x < (ring[j] - ring[i]) * (y - ring[i + 1]) / (ring[j + 1] - ring[i + 1]) + ring[i]) inside = !inside; return inside; };
/** The solids of a part: whole numbers of tenths, walls that face outwards, nothing hanging in the air, and no two tops that lie in each other. */
function sound(parts, part) {
	const solids = parts.filter(({ layer }) => layer === "face"), size = ring => { let sum = 0; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j] * ring[i + 1] - ring[i] * ring[j + 1]; return sum; };
	assert.ok(parts.some(({ layer }) => layer === "shade"), `${part} has a shadow`);
	for (const { rings, tags: { c, b, h } } of solids) {
		assert.ok(b >= 0 && h - b > 0.05 && h <= 30, `${part}: ${c} from ${b} to ${h}`);
		rings.forEach((ring, i) => assert.ok(i ? size(ring) < 0 : size(ring) > 0, `${part}: ${c} is inside out`));
	}
	let loose = 0, seen = 0;
	const xs = solids.flatMap(({ rings }) => rings[0].filter((_, i) => i % 2 === 0)), ys = solids.flatMap(({ rings }) => rings[0].filter((_, i) => i % 2)), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], held = new Set();
	for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) {
		const x = x0 + (i + 0.513) / 60 * (x1 - x0), y = y0 + (j + 0.487) / 60 * (y1 - y0), here = solids.filter(({ rings }) => within(rings, x, y)), tops = here.map(({ tags: { h } }) => h);
		for (const one of here) if (!one.tags.b || here.some(({ tags: { b, h } }) => b < one.tags.b && h >= one.tags.b)) held.add(one);
		for (const { tags: { c, b } } of here) if (b && c !== "blade") { seen++; if (!here.some(({ tags }) => tags.b < b && tags.h >= b - 0.051)) loose++; }
		const top = Math.max(...tops);
		// (Two of one colour look the same whichever is drawn: legs that meet across a narrow slot.)
		assert.ok(new Set(here.filter(({ tags: { h } }) => h === top).map(({ tags: { c } }) => c)).size < 2, `${part}: two tops at ${top} m, ${here.map(({ tags: { c } }) => c)}`);
	}
	assert.ok(loose <= seen * 0.01, `${part}: ${loose} of ${seen} places hang over the edge`);
	// (The blades of a fan hang on its hub. A piece may be too small for the grid.)
	for (const one of solids) if (one.tags.b && one.tags.c !== "blade" && !held.has(one)) assert.ok(solids.some(({ tags: { h } }) => Math.abs(h - one.tags.b) < 0.051), `${part}: ${one.tags.c} hangs in the air at ${one.tags.b} m`);
	for (const { tags: { z } } of parts.filter(({ layer }) => layer === "print")) assert.ok(solids.some(({ tags: { h } }) => z > h && z - h < 0.55), `${part}: print at ${z} m lies on nothing`);
}

test("each part has its pieces", async () => {
	const count = (faces, ...names) => names.map(name => faces.filter(c => c === name).length), house = { type: "house" }, shop = { type: "retail" }, hall = { type: "warehouse" }, tower = { type: "office", height: 60 }, tank = { type: "storage_tank" };
	for (const [part, building, tags, land, names, many] of [
		["resistor", HOME, house, , ["res", "tin"], [1, 2]], ["capacitor", HOME, house, , ["cap", "tin"], [1, 2]], ["tantalum", HOME, house, , ["tant", "bar", "tin"], [2, 1, 2]],
		["electrolytic", HOME, house, , ["base", "alu", "stripe"], [1, 1, 1]], ["coil", HOME, house, , ["copper", "winding"], [1, 2]], ["diode", LONG_HOME, house, , ["res", "band", "tin"], [2, 1, 2]], ["glass", LONG_HOME, house, , ["glass", "stripe"], [2, 1]],
		["led", HOME, house, , ["cream", "tin"], [1, 2]], ["transistor", HOME, house, , ["res", "tin"], [1, 0]], ["regulator", HOME, house, , ["tin", "hole"], [1, 1]], ["crystal", HOME, house, , ["can", "steel"], [1, 1]],
		["trimmer", HOME, house, , ["blue", "brass", "slot"], [1, 1, 3]], ["fuse", LONG_HOME, house, , ["cream", "tin"], [1, 2]],
		["chip", SHOP, shop, , ["ic", "dot"], [1, 1]], ["controller", SHOP, shop, , ["ic", "dot"], [1, 1]], ["relay", SHOP, shop, , ["blue", "bluetop"], [1, 1]], ["terminal", SHOP, shop, , ["green", "tin"], [2, 4]], ["module", SHOP, shop, , ["mod", "can", "pin"], [1, 1, 7]],
		["header", ROW, shop, , ["res", "pin"], [1, 14]], ["switches", SHOP, { type: "parking" }, , ["brick", "cream"], [1, 6]], ["transformer", SHOP, shop, , ["core", "tape"], [2, 1]], ["screen", SHOP, { type: "library" }, , ["base", "lcd"], [1, 1]],
		["gold", SHOP, {}, "hospital", ["ceramic", "goldlid"], [1, 1]], ["eprom", SHOP, {}, "hospital", ["ceramic", "window"], [1, 1]], ["processor", TOWER, tower, , ["pcb", "lid", "lidtop"], [1, 1, 1]], ["fan", TOWER, tower, , ["blade", "steel"], [7, 1]],
		["shield", HALL, hall, , ["can", "cantop"], [1, 1]], ["heatsink", HALL, hall, , ["can", "fin"], [1, 9]], ["port", HALL, { type: "train_station" }, , ["steel", "pin"], [1, 4]],
		["can", TANK, tank, , ["base", "alu", "stripe"], [1, 1, 1]], ["coin", TANK, tank, , ["can", "steel"], [1, 1]], ["buzzer", TANK, tank, , ["res", "ic"], [1, 1]], ["toroid", TANK, tank, , ["ferrite", "copper"], [1, 16]],
	]) {
		const { faces, parts } = await until(part, building, tags, land);
		assert.deepEqual(count(faces, ...names), many, part);
		assert.ok(parts.every(({ rings }) => rings.flat().every(Number.isFinite)), part);
		sound(parts, part);
	}
	assert.equal((await until("chip", SHOP, shop)).legs.length, 2, "legs on both long sides");
	assert.equal((await until("transistor", HOME, house)).legs.length, 3);
	assert.equal((await until("gold", SHOP, {}, "hospital")).legs.length, 4, "contacts all round");
	assert.equal((await until("shield", HALL, hall)).print[0].tags.c, "holes");
});

test("a street of houses is a good mix, and mostly resistors and capacitors", async () => {
	const seen = {};
	for (let id = 1; id <= 400; id++) { const { part } = await one(id % 2 ? HOME : LONG_HOME, { type: "house" }, undefined, id * 7919); seen[part] = (seen[part] ?? 0) + 1; }
	assert.ok(Object.keys(seen).length >= 12, JSON.stringify(seen));
	assert.ok(seen.resistor + seen.capacitor + (seen.electrolytic ?? 0) > 180 && Math.max(...Object.values(seen)) < 200, JSON.stringify(seen));
});

test("a tower whose height is only on its parts is still a processor", async () => {
	const base = metres(1000, 1000, 40, 36), made = maker(only(street({ building: [{ id: 7, rings: [base], tags: { type: "office" } }, { id: 8, rings: [base], tags: { type: "building:part", building_id: 7, height: 70 } }] })), false);
	await made.parts(AT);
	const all = await made.buildings(AT);
	assert.ok(["processor", "fan"].includes(all[0].part) && all.length === 1 && all[0].metres === 70);
});

test("every colour a piece asks for has one, day and night", async () => {
	const { DAY, NIGHT } = compile("looks/circuitBuildings", { "mapbox-gl": { default: {} } });
	assert.deepEqual(Object.keys(DAY), Object.keys(NIGHT));
	// Every word in the drawing part of the program that could be a colour, and every one that was used.
	const asked = new Set();
	for (const [rings, tags, land] of [[HOME, { type: "house" }], [LONG_HOME, { type: "house" }], [SHOP, { type: "retail" }], [ROW, { type: "retail" }], [SHOP, { type: "parking" }], [SHOP, { type: "library" }], [HALL, { type: "warehouse" }], [HALL, { type: "train_station" }], [TOWER, { type: "office", height: 60 }], [SHOP, {}, "school"], [TANK, { type: "storage_tank" }]])
		for (let id = 1; id < 120; id++) for (const name of (await one(rings, tags, land, id)).faces) asked.add(name);
	assert.ok(asked.size > 40, `${asked.size}`);
	for (const name of asked) assert.ok(DAY[name], name);
	for (const name of Object.keys(DAY)) assert.ok(asked.has(name) || name === "cap", `${name} is never used`);
});

test("a shape cut in two keeps all of itself, and the arms of a U come apart", () => {
	const U = [[[0, 0], [30, 0], [30, 20], [20, 20], [20, 8], [10, 8], [10, 20], [0, 20]]];
	const arms = slice(U, 0, -1, -12);
	assert.deepEqual(arms.map(arm => Math.round(area(arm))).sort(), [80, 80]);
	const L = [[[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]], court = [box(0, 0, 40, 40), box(15, 15, 25, 25).reverse()];
	for (const shape of [U, L, court]) for (const turn of [0, 0.3, 0.8, 1.57, 2.5, 4]) for (const d of [-20, -5, 0, 6, 9.99, 10, 15, 20, 22, 31]) {
		const [nx, ny] = [Math.cos(turn), Math.sin(turn)], both = [slice(shape, nx, ny, d), slice(shape, -nx, -ny, -d)];
		const sum = both.flat().reduce((all, piece) => all + area(piece), 0);
		assert.ok(Math.abs(sum - area(shape)) < 0.05, `${turn} ${d}: ${sum} of ${area(shape)}`);
		for (const [i, side] of both.entries()) for (const [x, y] of side.flat(2)) assert.ok((x * nx + y * ny - d) * (i ? -1 : 1) < 1e-4);
	}
});

test("a building over a tile's edge is one building, the same from both tiles", async () => {
	const right = { ...AT, x: AT.x + 1 }, shape = metres(E - 300, 1000, 50, 30), cut = (from, dx) => box(Math.max(shape[0][0] - dx, -80), 1000, Math.min(shape[1][0] - dx, E + 80), shape[2][1]);
	const tiles = { [AT.x]: street({ building: [{ id: 9, rings: [cut(0, 0)], tags: { type: "retail" } }] }), [right.x]: street({ building: [{ id: 9, rings: [cut(1, E)], tags: { type: "retail" } }] }) };
	const made = maker(at => Promise.resolve(at.y === AT.y ? tiles[at.x] ?? null : null), false);
	await Promise.all([made.parts(AT), made.parts(right)]);
	const [[a], [b]] = await Promise.all([made.buildings(AT), made.buildings(right)]);
	assert.ok(!a.torn && !b.torn);
	assert.equal(a.part, b.part);
	assert.ok(Math.abs(a.area * UNIT * UNIT - 1500) < 15, `${a.area * UNIT * UNIT}`);
	assert.ok(Math.abs(a.area - b.area) < 1e-6 && a.seed === b.seed && Math.abs(a.bounds[0] - b.bounds[0] - E) < 1e-6);
	const words = (await Promise.all([made.parts(AT), made.parts(right)])).map(parts => parts.filter(({ layer }) => layer === "print").length);
	assert.equal(words[0] + words[1], 1, "its number is written once");
});

test("a building at an angle over an edge is found again on the other side, and so is one through three tiles", async () => {
	// Crossings are worked out, and must still be exactly on the edge.
	const wide = (n, at) => ({ z: 16, x: AT.x + n, y: AT.y + at }), across = (ring, upright) => {
		const turned = upright ? ring.map(([x, y]) => [y, x]).reverse() : ring, tile = n => street({ building: [{ id: 9, rings: [turned.map(([x, y]) => upright ? [x, y - n * E] : [x - n * E, y])], tags: { type: "warehouse" } }] });
		return maker(at => { const n = upright ? at.y - AT.y : at.x - AT.x, off = upright ? at.x - AT.x : at.y - AT.y; return Promise.resolve(off || n < 0 || n > 3 ? null : tile(n)); }, false);
	};
	for (const upright of [false, true]) for (const [ring, tiles] of [[[[3928, 1240], [4175, 1353], [4122, 1468], [3876, 1355]], 2], [[[4000, 1000], [4300, 1077], [4231, 1291], [3929, 1213]], 2], [[[3000, 1000], [10_000, 1100], [9980, 2000], [2980, 1900]], 3]]) {
		const made = across(ring, upright), found = await Promise.all(Array.from({ length: tiles }, (_, n) => made.buildings(upright ? wide(0, n) : wide(n, 0))));
		const whole = ring.reduce((sum, [x, y], i) => { const [a, b] = ring[(i + 1) % 4]; return sum + x * b - a * y; }, 0) / 2;
		for (const list of found) { assert.equal(list.length, 1); assert.ok(!list[0].torn); assert.ok(Math.abs(list[0].area - whole) < whole * 0.004, `${list[0].area} ${whole}`); assert.equal(list[0].seed, found[0][0].seed); }
	}
});

test("when the next tile cannot be had the building waits as a plain body, and is made as soon as it can", async () => {
	let up = false;
	const next = street({ building: [{ id: 9, rings: [box(-80, 1000, 300, 1300)], tags: { type: "retail" } }] }), here = street({ building: [{ id: 9, rings: [box(E - 300, 1000, E + 80, 1300)], tags: { type: "retail" } }] });
	const made = maker(at => at.x === AT.x && at.y === AT.y ? Promise.resolve(here) : up ? Promise.resolve(at.x === AT.x + 1 && at.y === AT.y ? next : null) : Promise.reject(new Error("no signal")), false);
	const faces = async () => (await made.parts(AT)).map(({ tags: { c } }) => c);
	assert.deepEqual(await faces(), ["ic"], "its shadow would end at the edge of the tile");
	up = true;
	assert.ok((await faces()).length > 1);
});

test("a tile that is slow to come does not hold back its neighbours, and the map is told to ask again until all is whole", async () => {
	const { default: Provider } = await import(`data:text/javascript,${encodeURIComponent(partsProgram())}#slow`), real = globalThis.fetch;
	const next = street({ building: [{ id: 9, rings: [box(-80, 1000, 300, 1300)], tags: { type: "retail" } }] }), here = street({ building: [{ id: 9, rings: [box(E - 300, 1000, E + 80, 1300)], tags: { type: "retail" } }, { id: 7, rings: [metres(1000, 1000, 14, 10)], tags: { type: "house" } }] });
	let come;
	const signals = [];
	globalThis.fetch = (url, { signal }) => { signals.push(signal); return url.includes(`/${AT.x}/`) ? Promise.resolve(new Response(here)) : new Promise(done => { come = () => done(new Response(next)); }); };
	try {
		const provider = new Provider({ offline: false, street: "" }), ask = () => provider.loadTile(AT, { request: { url: `https://tiles.example.test/${AT.z}/${AT.x}/${AT.y}.pbf` } }), began = Date.now(), first = await ask();
		assert.ok(Date.now() - began < 4000);
		assert.ok(first.data.byteLength > 100);
		const wait = ({ expires }) => new Date(expires) - Date.now();
		assert.ok(wait(first) > 3000 && wait(first) < 20_000, "soon asked for again");
		assert.ok(signals.every(signal => signal instanceof AbortSignal), "nothing is waited for without end");
		come();
		await new Promise(done => setTimeout(done, 20));
		const second = await ask();
		assert.ok(wait(second) > 3_600_000 && second.data.byteLength > first.data.byteLength, "whole now, and left alone");
	} finally { globalThis.fetch = real; }
});

test("a tile that could not be had is tried again for as long as it is wanted", async t => {
	const { default: Provider } = await import(`data:text/javascript,${encodeURIComponent(partsProgram())}#again`), real = globalThis.fetch, tile = street({ building: [{ id: 7, rings: [metres(1000, 1000, 14, 10)], tags: { type: "house" } }] });
	let asked = 0, answer = () => Promise.reject(new TypeError("Failed to fetch"));
	globalThis.fetch = () => { asked++; return answer(); };
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(setImmediate); };
	try {
		const provider = new Provider({ offline: false, street: "" }), wanted = new AbortController(), ask = signal => provider.loadTile(AT, { request: { url: `https://tiles.example.test/${AT.z}/${AT.x}/${AT.y}.pbf` }, signal });
		const got = ask(wanted.signal);
		await settle(); t.mock.timers.tick(4000); await settle();
		assert.equal(asked, 2);
		answer = () => Promise.resolve(new Response(tile));
		t.mock.timers.tick(4000);
		assert.ok((await got).data.byteLength > 50);
		const other = new Provider({ offline: false, street: "" }), left = new AbortController();
		answer = () => Promise.reject(new TypeError("Failed to fetch"));
		const gone = assert.rejects(other.loadTile(AT, { request: { url: `https://tiles.example.test/${AT.z}/${AT.x}/${AT.y}.pbf` }, signal: left.signal }));
		await settle(); left.abort(); t.mock.timers.tick(4000); await gone;
		answer = () => Promise.resolve(new Response(null, { status: 403 }));
		await assert.rejects(new Provider({ offline: false, street: "" }).loadTile(AT, { request: { url: "https://tiles.example.test/" }, signal: wanted.signal }), /403/);
	} finally { globalThis.fetch = real; }
});

test("if the workers cannot load the program the plain chips come back", t => {
	t.mock.method(console, "warn", () => {});
	const { partsReady, partsLost } = compile("looks/circuitBuildings", { "mapbox-gl": { __esModule: true, default: { addTileProvider: () => {} } } });
	assert.ok(partsReady());
	assert.ok(!partsLost("Failed to fetch") && !partsLost(undefined) && partsReady());
	const said = readFileSync(require.resolve("mapbox-gl/dist/mapbox-gl-dev.js"), "utf8");
	for (const words of ['TileProvider "${name}" failed to load', "Could not load tile provider ${tileProvider.name}"]) assert.ok(said.includes(words), "still what Mapbox says");
	assert.ok(partsLost('TileProvider "brava-parts" failed to load: Failed to fetch'));
	assert.ok(!partsReady());
	assert.ok(!partsLost('TileProvider "brava-parts" failed to load: Failed to fetch'), "once");
});

test("a wing keeps its lid and print on the building", async () => {
	const L = [metres(1000, 1000, 60, 60)[0], metres(1000, 1000, 60, 60)[1], ...[[60, 16], [16, 16], [16, 60], [0, 60]].map(([x, y]) => [Math.round(1000 + x / UNIT), Math.round(1000 + y / UNIT)])];
	const { parts } = await until("chip", [L], { type: "retail" });
	const inside = ([x, y]) => x > L[0][0] && y > L[0][1] && x < L[1][0] && y < L[5][1] && (x < L[4][0] || y < L[3][1]);
	for (const { rings: [[x, y]] } of parts.filter(({ layer }) => layer === "print")) assert.ok(inside([x, y]));
	const [dot] = parts.filter(({ tags }) => tags.c === "dot");
	for (let i = 0; i < dot.rings[0].length; i += 2) assert.ok(inside([dot.rings[0][i], dot.rings[0][i + 1]]));
});

test("from further off a part is the same, without the little things nobody could see", async () => {
	const corners = parts => parts.filter(({ layer }) => layer === "face").reduce((sum, { rings }) => sum + rings.flat().length / 2, 0), up = { z: 15, x: AT.x / 2, y: AT.y / 2 };
	// A wall with a step of two metres in it.
	const step = (m, n) => [Math.round(1000 + m / UNIT), Math.round(1000 + n / UNIT)], shop = [[step(0, 0), step(20, 0), step(20, 2), step(40, 2), step(40, 20), step(0, 20)]], shed = [metres(3000, 3000, 5, 4)];
	let whole = 0;
	for (let id = 1; id < 40; id++) {
		const features = [{ id, rings: shop, tags: { type: "retail" } }, { id: id + 1000, rings: shed, tags: { type: "garage" } }];
		const half = features.map(one => ({ ...one, rings: one.rings.map(ring => ring.map(([x, y]) => [Math.round(x / 2), Math.round(y / 2)])) }));
		const made = maker(at => Promise.resolve(at.z === 16 && at.x === AT.x && at.y === AT.y ? street({ building: features }) : at.z === 15 && at.x === up.x && at.y === up.y ? street({ building: half }) : null), false);
		const near = await made.parts(AT), far = await made.parts(up), [a] = await made.buildings(AT), [b] = await made.buildings(up);
		assert.equal(a.part, b.part);
		assert.ok(corners(far) < corners(near), a.part);
		const body = parts => Math.max(...parts.filter(({ layer, tags: { b } }) => layer === "face" && !b).map(({ rings }) => rings[0].length / 2));
		if (a.part === "chip" || a.part === "relay") { whole++; assert.deepEqual([body(near.filter(({ tags: { c } }) => c !== "leg")), body(far)], [6, 4], "the step in the wall"); }
		assert.ok(!far.some(({ layer, tags: { c } }) => layer === "print" || ["leg", "pad", "dot", "slot"].includes(c)), a.part);
		assert.equal(far.filter(({ layer }) => layer === "shade").length > 0, true);
		assert.ok(near.some(({ rings: [[x]] }) => x > 2900) && !far.some(({ rings: [[x]] }) => x > 1450), "a garage is only there from near by");
		sound(far, a.part);
	}
	assert.ok(whole > 3);
});

test("a shadow falls to the east, as far as the part is high, and covers the ground between", async () => {
	const [[[x0, y0], , [x1, y1]]] = HOME, reach = async part => { const { parts } = await until(part, HOME, { type: "house" }), xs = parts.filter(({ layer }) => layer === "shade").flatMap(({ rings }) => rings.flat().filter((_, i) => i % 2 === 0)); return [Math.min(...xs), Math.max(...xs)].map((x, i) => (x - (i ? x1 : x0)) * UNIT); };
	const [low, high] = [await reach("resistor"), await reach("electrolytic")];
	assert.ok(low[0] > -0.1 && low[0] < 14 && low[1] > 1.5 && high[1] > low[1] + 1, `${low} ${high}`);
	const { parts } = await until("resistor", HOME, { type: "house" }), [{ rings }] = parts.filter(({ layer }) => layer === "shade"), dark = (x, y) => rings.some(ring => within([ring], x, y));
	assert.ok(dark(x1 + 1 / UNIT, (y0 + y1) / 2) && dark((x0 + x1) / 2, y1 + 0.3 / UNIT) && !dark(x0 - 1 / UNIT, (y0 + y1) / 2) && !dark((x0 + x1) / 2, y0 - 0.3 / UNIT));
});

/** Points of a shape in metres, turned, as a ring in the tile. */
const drawn = (points, turn = 0, at = 1500) => points.map(([x, y]) => [Math.round(at + (x * Math.cos(turn) - y * Math.sin(turn)) / UNIT), Math.round(at + (x * Math.sin(turn) + y * Math.cos(turn)) / UNIT)]);
const U = [[0, 0], [10, 0], [10, 30], [20, 30], [20, 0], [40, 0], [40, 40], [0, 40]];

test("no shadow falls where the light gets in: the notch of a U, at any angle", async () => {
	for (const turn of [0, 0.35, 0.8, 1.6, 2.4, 3.5, 5]) {
		const shape = [drawn(U, turn)], { parts } = await until("chip", shape, { type: "retail" }), h = parts.find(({ tags: { c } }) => c === "ic").tags.h, shade = parts.filter(({ layer }) => layer === "shade").flatMap(({ rings }) => rings), flat = shape.map(ring => ring.flat());
		assert.ok(shade.every(ring => ring.length === 8));
		const xs = shape[0].map(([x]) => x), ys = shape[0].map(([, y]) => y);
		let wrong = 0, dark = 0;
		for (let x = Math.min(...xs) - 20 / UNIT; x < Math.max(...xs) + 20 / UNIT; x += 1.1 / UNIT) for (let y = Math.min(...ys) - 20 / UNIT; y < Math.max(...ys) + 20 / UNIT; y += 1.1 / UNIT) {
			if (within(flat, x, y)) continue;
			// Back along the way the shadow fell: is the building there?
			let truly = false;
			for (let t = 0; t <= 1 && !truly; t += 0.02) truly = within(flat, x - t * h * 0.62 / UNIT, y - t * h * 0.2 / UNIT);
			const is = shade.some(ring => within([ring], x, y));
			if (is) dark++;
			if (is !== truly) wrong++;
		}
		assert.ok(dark > 20 && wrong < 12, `${turn}: ${wrong} wrong, ${dark} dark`);
	}
});

test("nothing hangs over the edge of an awkward building, whatever part it is", async () => {
	const arc = (from, to, r) => Array.from({ length: 13 }, (_, i) => from + (to - from) * i / 12).map(a => [r * Math.cos(a) + 60, r * Math.sin(a) + 60]);
	const shapes = {
		u: [U], slot: [[[0, 0], [60, 0], [60, 19], [22, 19], [22, 20.2], [60, 20.2], [60, 40], [0, 40]]], well: [box(0, 0, 40, 36), [[10.9, 16], [10.9, 19], [12.3, 19], [12.3, 16]]], stairs: [[[0, 0], [90, 0], [90, 12], [120, 12], [120, 24], [150, 24], [150, 40], [60, 40], [60, 28], [30, 28], [30, 16], [0, 16]]],
		arc: [[...arc(0, 2.6, 60), ...arc(2.6, 0, 52)]], thin: [[...arc(0, 2.2, 60), ...arc(2.2, 0, 56)]], slant: [[[0, 0], [70, 14], [64, 40], [6, 30]]], tooth: [[[0, 0], [30, 0], [30, 8], [24, 12], [16, 9], [8, 13], [0, 9]]], wedge: [[[0, 0], [50, 0], [10, 36]]],
	};
	const kinds = [[{ type: "retail" }], [{ type: "warehouse" }], [{ type: "train_station" }], [{ type: "library" }], [{ type: "office", height: 60 }], [{ type: "house" }], [{}, "school"], [{ type: "parking" }]], seen = new Set();
	for (const [name, rings] of Object.entries(shapes)) for (const turn of [0, 0.5, 2.1]) for (const [tags, land] of kinds) for (let id = 1; id < 10; id++) {
		const { part, parts } = await one(rings.map(ring => drawn(ring, turn)), tags, land, id * 31);
		seen.add(part);
		sound(parts, `${name} at ${turn} as ${part}`);
		// A hole in a solid is inside it, and clear of its other holes.
		for (const { rings: [outer, ...holes], tags: { c } } of parts.filter(({ layer }) => layer === "face")) holes.forEach((hole, i) => {
			for (let k = 0; k < hole.length; k += 2) { assert.ok(within([outer], hole[k], hole[k + 1]), `${name} ${part}: a hole of ${c} is outside`); assert.ok(!holes.some((other, j) => j !== i && within([other], hole[k], hole[k + 1])), `${name} ${part}: two holes of ${c} meet`); }
		});
	}
	assert.ok(seen.size > 14, [...seen].join());
});

test("neighbours that are one shape in this tile and two in the next do not cut holes in each other", async () => {
	const ring = (x0, y0, x1, y1) => box(x0, y0, x1, y1), here = street({ building: [{ id: 0, rings: [ring(E - 300, 1000, E, 1600)], tags: {} }] }), next = street({ building: [{ id: 0, rings: [ring(0, 1000, 300, 1300)], tags: {} }, { id: 0, rings: [ring(0, 1250, 200, 1600)], tags: {} }] });
	const made = maker(at => Promise.resolve(at.y === AT.y && at.x === AT.x ? here : at.y === AT.y && at.x === AT.x + 1 ? next : null), true);
	for (const { rings } of await made.buildings({ ...AT, z: 14 })) { const sizes = rings.map(points => { let sum = 0; for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) sum += points[j] * points[i + 1] - points[i] * points[j + 1]; return sum; }); assert.ok(sizes[0] > 0 && sizes.slice(1).every(size => size < 0), `${sizes}`); }
});

test("when a building's arms lie over each other in the next tile they are not joined, and each is still drawn", async () => {
	const here = street({ building: [{ id: 0, rings: [[[E - 300, 1000], [E, 1000], [E, 1200], [E - 200, 1200], [E - 200, 1400], [E, 1400], [E, 1600], [E - 300, 1600]]], tags: {} }] });
	const next = street({ building: [{ id: 0, rings: [[[0, 1000], [300, 1000], [300, 1500], [100, 1500], [100, 1200], [0, 1200]]], tags: {} }, { id: 0, rings: [box(0, 1400, 300, 1600)], tags: {} }] });
	const made = maker(at => Promise.resolve(at.y === AT.y && at.x === AT.x ? here : at.y === AT.y && at.x === AT.x + 1 ? next : null), true), list = await made.buildings({ ...AT, z: 14, x: AT.x + 1 });
	assert.deepEqual(list.map(({ torn, bounds }) => [torn, ...bounds]), [[true, 0, 1000, 300, 1500], [true, 0, 1400, 300, 1600]]);
});

test("a building is not called broken for a corner that only just goes over the edge of a tile", async () => {
	const turned = (x, y, turn) => [Math.round(E + x * Math.cos(turn) - y * Math.sin(turn)), Math.round(1000 + x * Math.sin(turn) + y * Math.cos(turn))];
	for (let i = 0; i < 1500; i++) {
		// A notched building whose far corners end up to a few steps past the edge.
		const turn = i * 0.7 % 6.28, long = 90 + i * 37 % 300, wide = 80 + i * 53 % 200, points = [[0, 0], [long, 0], [long, wide], [long * 0.6, wide], [long * 0.6, wide * 0.7], [long * 0.3, wide * 0.7], [long * 0.3, wide], [0, wide]].map(([x, y]) => turned(x, y, turn));
		const past = Math.max(...points.map(([x]) => x)) - E - 1 - i % 5, ring = points.map(([x, y]) => [x - past, y]);
		const made = maker(at => Promise.resolve(at.y !== AT.y || at.x < AT.x || at.x > AT.x + 1 ? null : street({ building: [{ id: 0, rings: [ring.map(([x, y]) => [x - (at.x - AT.x) * E, y])], tags: {} }] })), true);
		for (const { torn } of await made.buildings({ ...AT, z: 14 })) assert.ok(!torn, `${i}: ${JSON.stringify(ring)}`);
	}
});

test("no sliver of a shadow is written inside out, or the rest would be holes in it", async () => {
	const size = ring => { let sum = 0; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j] * ring[i + 1] - ring[i] * ring[j + 1]; return sum; };
	let seen = 0;
	// Walls that run almost the way the light does.
	for (let id = 1; id < 60; id++) for (const off of [-2, -1, 0, 1, 2]) {
		const long = 280 + id * 7, [dx, dy] = [long, Math.round(long * 0.2 / 0.62) + off], corner = [1000, 1000], shape = [corner, [1000 + dx, 1000 + dy], [1000 + dx - dy, 1000 + dy + dx], [1000 - dy, 1000 + dx]];
		const made = maker(only(street({ building: [{ id, rings: [shape], tags: { type: "retail" } }] })), false);
		for (const at of [AT, { ...AT, z: 15, x: AT.x >> 1, y: AT.y >> 1 }]) for (const { layer, rings } of await made.parts(at)) if (layer === "shade") { seen++; for (const ring of rings) assert.ok(size(ring.map(value => Math.round(value * 2))) > 0, `${id} ${off}`); }
	}
	assert.ok(seen > 200, `${seen}`);
});

test("the ground inside a ring lies in its shadow", async () => {
	const { parts } = await until("toroid", TANK, { type: "storage_tank" }), [, hole] = parts.find(({ tags: { c } }) => c === "ferrite").rings, shade = parts.filter(({ layer }) => layer === "shade").flatMap(({ rings }) => rings);
	const xs = hole.filter((_, i) => i % 2 === 0), ys = hole.filter((_, i) => i % 2), x = Math.min(...xs) + 1 / UNIT, y = (Math.min(...ys) + Math.max(...ys)) / 2;
	assert.ok(shade.some(ring => within([ring], x, y)));
});

test("words behind a taller part are left out, as Mapbox would draw them over it", async () => {
	const words = async (gap, height) => {
		const made = maker(only(street({ building: [{ id: 1, rings: [metres(1000, 1000, 30, 12)], tags: { type: "retail" } }, { id: 2, rings: [metres(1000, Math.round(1000 + (12 + gap) / UNIT), 40, 36)], tags: { type: "office", height } }] })), false);
		return (await made.parts(AT)).filter(({ layer, rings: [[, y]] }) => layer === "print" && y < 1000 + 12 / UNIT).length;
	};
	assert.equal(await words(1, 60), 0);
	assert.equal(await words(25, 60), 1, "far enough off");
});

test("offline, where both come from one tile, the near and the far version are kept apart whichever comes first", async () => {
	const flat = { z: 14, x: AT.x / 4, y: AT.y >> 2 }, tile = street({ building: [{ id: 0, rings: [metres(200, 200, 160, 80)], tags: { height: 5 } }], landuse: [{ rings: [box(0, 0, E, E)], tags: { class: "school" } }] });
	const ask = async order => { const made = maker(at => Promise.resolve(at.z === 14 && at.x === flat.x && at.y === flat.y ? tile : null), true), got = {}; for (const z of order) got[z] = (await made.parts({ z, x: flat.x * 2 ** (z - 14), y: flat.y * 2 ** (z - 14) })).map(({ layer, tags }) => tags.c ?? layer).sort(); return got; };
	const a = await ask([15, 16]), b = await ask([16, 15]);
	assert.deepEqual(a, b);
	assert.ok(a[15].length && a[16].length > a[15].length, JSON.stringify(a));
});

test("no legs go into the building next door", async () => {
	const a = metres(1000, 1000, 40, 20), b = metres(1000, a[2][1], 40, 20), made = maker(only(street({ building: [{ id: 7, rings: [a], tags: { type: "parking" } }, { id: 8, rings: [b], tags: { type: "parking" } }] })), false);
	const legs = (await made.parts(AT)).filter(({ tags: { c } }) => c === "leg");
	assert.equal(legs.length, 2, "one row for each, on the side that is free");
});

test("the tile that is written reads back the same, and a tile zoomed in has the same parts", async () => {
	const tile = encode([{ layer: "face", type: 3, near: false, rings: [[10, 20, 400, 20, 400, 300.5, 10, 300.5]], tags: { c: "ic" } }]);
	// Read with Mapbox's own reader.
	const { VectorTile } = await import("@mapbox/vector-tile"), { PbfReader } = await import("pbf"), read = new VectorTile(new PbfReader(new Uint8Array(tile)));
	const layer = read.layers.face, feature = layer.feature(0);
	assert.deepEqual([layer.extent, feature.type, { ...feature.properties }], [E * 2, 3, { c: "ic" }]);
	assert.deepEqual(feature.loadGeometry()[0].slice(0, 4).map(({ x, y }) => [x / 2, y / 2]), [[10, 20], [400, 20], [400, 300.5], [10, 300.5]]);
	const { pieces } = decode(new Uint8Array(street({ building: [{ id: 3, rings: [box(0, 0, 100, 100), box(20, 20, 60, 60).reverse()], tags: { type: "house", height: 5 } }] })));
	assert.deepEqual(pieces.map(({ id, kind, metres: high, rings }) => [id, kind, high, rings.length]), [[3, "house", 5, 2]]);
	const made = maker(only(street({ building: [{ id: 7, rings: [metres(1000, 1000, 16, 10)], tags: { type: "house" } }] })), false);
	const whole = await made.parts(AT), quarter = await made.parts({ z: 17, x: AT.x * 2, y: AT.y * 2 });
	assert.deepEqual(quarter.map(({ tags }) => tags), whole.map(({ tags }) => tags));
	assert.deepEqual(quarter[0].rings[0], whole[0].rings[0].map(value => value * 2));
});
