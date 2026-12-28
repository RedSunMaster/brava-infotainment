// The comic book style: its dots, its layers, the car, and the words that burst out beside it.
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
const THREE = require("three");
const patterns = load("looks/comicPatterns"), words = load("looks/comicWords"), cars = load("looks/comicCar"), { comicLayers, comic } = load("looks/comic"), { streetData } = load("lib/streetData"), { comicInfo } = load("looks/comicInfo");
const { SHOWN_S, REST_S, BALLOON } = words;

const pictures = patterns.comicPictures();
test("every picture is solid, and goes on over its edges with no seam", () => {
	for (const [name, { data: { width, height, data } }] of Object.entries(pictures)) {
		assert.equal(data.length, width * height * 4, name);
		if (name === "lights") continue;
		// The step from the last column to the first (and row) is like any other step between neighbours.
		const step = (ax, ay, bx, by) => [0, 1, 2].reduce((sum, c) => sum + Math.abs(data[(ay * width + ax) * 4 + c] - data[(by * width + bx) * 4 + c]), 0);
		const columns = Array.from({ length: width }, (_, x) => Array.from({ length: height }, (_, y) => step(x, y, (x + 1) % width, y)).reduce((a, b) => a + b));
		const rows = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => step(x, y, x, (y + 1) % height)).reduce((a, b) => a + b));
		assert.ok(columns.at(-1) <= Math.max(...columns.slice(0, -1)), `${name} columns`);
		assert.ok(rows.at(-1) <= Math.max(...rows.slice(0, -1)), `${name} rows`);
		for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 255, name);
	}
});
test("dots wrap: a picture of dots is the same moved along by whole steps", () => {
	const { data: { data, width } } = patterns.halftone({ size: 32, step: 16, ground: "#ffffff", dot: "#000000", radius: () => 4 });
	for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) assert.equal(data[(y * width + x) * 4], data[(y * width + ((x + 16) % 32)) * 4]);
	assert.ok(data[0] < 10 && data[8 * 4] > 250);
});

/** Every colour in a style's paint. */
const colours = value => typeof value === "string" ? value.match(/^#[0-9a-f]{6}$/i) ? [value] : [] : Array.isArray(value) ? value.flatMap(colours) : value && typeof value === "object" ? Object.values(value).flatMap(colours) : [];
const bright = hex => patterns.rgb(hex).reduce((sum, part, i) => sum + (part / 255) * [0.21, 0.72, 0.07][i], 0);
const sceneOf = (offline, period) => ({ offline, period, dark: period === "night", data: streetData(offline), picture: name => { assert.ok(pictures[name], `no picture ${name}`); return `brava-comic-${name}`; } });

for (const offline of [false, true]) for (const period of ["day", "night"]) test(`the layers are sound ${offline ? "offline" : "online"} by ${period}`, () => {
	const layers = comicLayers(sceneOf(offline, period));
	assert.equal(new Set(layers.map(layer => layer.id)).size, layers.length);
	const known = value => value !== undefined && !Number.isNaN(value) && (typeof value !== "object" || value === null || Object.values(value).every(known));
	for (const layer of layers) {
		assert.ok(known(layer), layer.id);
		assert.ok(["background", "fill", "line"].includes(layer.type) && Object.keys(layer.paint).every(key => key.startsWith(`${layer.type}-`)), layer.id);
		if (layer.source === "streets" || layer.source === "world") assert.ok(layer["source-layer"] && layer.filter, layer.id);
		else if (layer.type !== "background") assert.match(layer.source, /^trail(-end)?$/);
	}
	for (const { id, type, paint } of layers) assert.equal(paint[`${type}-emissive-strength`], 1, id);
	// Drawn at any one zoom, not counting those far from the street.
	for (let zoom = 0; zoom <= 20; zoom++) assert.ok(layers.filter(({ minzoom = 0, maxzoom = 24 }) => minzoom <= zoom && maxzoom > zoom).length <= 17);
	assert.equal(layers[0].type, "background");
});
test("night changes only the paint, and nothing big in it glares", () => {
	for (const offline of [false, true]) {
		const [day, night] = ["day", "night"].map(period => comicLayers(sceneOf(offline, period)));
		// (The lights are put on and out by the style itself.)
		const bare = layers => layers.map(({ paint, layout, ...rest }) => ({ ...rest, layout: { ...layout, visibility: 0 }, paint: Object.keys(paint) }));
		assert.deepEqual(bare(day), bare(night));
		for (const { id, paint } of night) if (/ground|land|water|roof|roads/.test(id)) for (const colour of colours(paint)) assert.ok(bright(colour) < 0.62, `${id} ${colour}`);
	}
	for (const [name, { data: { data, width } }] of Object.entries(pictures)) if (name.endsWith("-night")) { let sum = 0; for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2]; assert.ok(sum / (width * width * 765) < 0.4, name); }
});

test("offline there is water at every zoom, and New Zealand's own coast goes over the rough one", () => {
	const layers = comicLayers(sceneOf(true, "day")), order = layers.map(layer => layer.id);
	for (const id of ["shore", "water"]) for (let zoom = 0; zoom < 20; zoom += 0.5) assert.ok(layers.some(layer => layer.id.replace("-world", "") === id && (layer.minzoom ?? 0) <= zoom && (layer.maxzoom ?? 24) > zoom), `${id} at ${zoom}`);
	const found = ["water-world", "mainland-0", "shore", "water"].map(id => order.indexOf(id));
	assert.ok(found.every((at, i) => at > (found[i - 1] ?? -1)), order.join(", "));
});

/** How wide a road is drawn, by a small reading of the few expressions roadWidth uses. */
function widthAt(expression, kind, zoom) {
	const read = e => {
		if (!Array.isArray(e)) return e;
		const [op, ...rest] = e;
		if (op === "+") return rest.map(read).reduce((a, b) => a + b);
		if (op === "*") return rest.map(read).reduce((a, b) => a * b);
		if (op === "max") return Math.max(...rest.map(read));
		if (op === "match") { for (let i = 1; i < rest.length - 1; i += 2) if ([rest[i]].flat().includes(kind)) return read(rest[i + 1]); return read(rest.at(-1)); }
		throw new Error(op);
	};
	const stops = expression.slice(3);
	for (let i = 2; i < stops.length; i += 2) if (zoom <= stops[i]) { const from = stops[i - 2], t = (2 ** (zoom - from) - 1) / (2 ** (stops[i] - from) - 1); return read(stops[i - 1]) * (1 - t) + read(stops[i + 1]) * t; }
	return read(stops.at(-1));
}
test("a road is never thinner for zooming in, its ink is outside it, and a bigger road is wider and more thickly inked", () => {
	const { roadWidth } = load("looks/comic"), data = streetData(false), road = roadWidth(data, false), inked = roadWidth(data, true), kinds = ["motorway", "primary", "secondary", "street", "service"];
	for (let zoom = 6; zoom <= 20; zoom += 0.5) {
		const wide = kinds.map(kind => widthAt(road, kind, zoom)), ink = kinds.map((kind, i) => widthAt(inked, kind, zoom) - wide[i]);
		for (let i = 0; i < kinds.length; i++) {
			assert.ok(ink[i] >= 0 && (i === 0 || (wide[i] <= wide[i - 1] && ink[i] <= ink[i - 1])), `${kinds[i]} at ${zoom}`);
			assert.ok(widthAt(road, kinds[i], zoom + 0.5) >= wide[i] - 1e-9, `${kinds[i]} from ${zoom}`);
		}
	}
	// Close up it is the road's own width: 13 m of it at zoom 18 is about 60 pixels.
	assert.ok(Math.abs(widthAt(road, "primary", 18) - 13 * 73.3 / 16) < 1);
});

/** Drives the words for some seconds: how hard the car is speeding up at each moment, and what was said when. */
function said(seconds, accel) {
	const shouts = new words.Shouts(), out = [];
	let last = null;
	for (let t = 0; t < seconds; t += 0.05) { shouts.update(0.05, accel(t)); if (shouts.word !== last) out.push([+t.toFixed(2), last = shouts.word]); }
	return out;
}
test("ordinary driving says nothing, and neither does a bad fix", () => {
	assert.deepEqual(said(60, t => 2.5 * Math.sin(t)), []);
	assert.deepEqual(said(10, t => t > 3 && t < 4 ? -40 : 0), []);
});
test("hard braking is a SCREECH! and pulling away hard a WHOOSH!, for about 1.2 seconds", () => {
	for (const [accel, word] of [[-4, "SCREECH!"], [3, "WHOOSH!"]]) {
		const [[from, first], [until, then], ...more] = said(20, t => t >= 1 && t < 4 ? accel : 0);
		assert.equal(first, word); assert.equal(then, null); assert.deepEqual(more, []);
		assert.ok(until - from >= SHOWN_S - 0.06 && until - from < 1.35 && from < 1.1);
	}
});
test("it never nags: once for one long push, and at least 4 seconds between words", () => {
	assert.equal(said(60, () => 3).length, 2);
	const often = said(60, t => Math.floor(t) % 2 ? -4 : 3), shown = often.filter(([, word]) => word).map(([t]) => t), gone = often.filter(([, word]) => !word).map(([t]) => t);
	assert.ok(shown.length > 5);
	shown.slice(1).forEach((t, i) => assert.ok(t - gone[i] >= REST_S - 0.06, `${gone[i]} to ${t}`));
});
test("a word pops in a little too big, settles, and shrinks away", () => {
	const shouts = new words.Shouts(), sizes = [];
	shouts.update(0.01, -4);
	assert.ok(shouts.size < 0.1);
	while (shouts.word) { sizes.push(shouts.size); shouts.update(0.01, 0); }
	assert.ok(Math.max(...sizes) > 1.05 && Math.max(...sizes) < 1.2);
	assert.ok(Math.abs(sizes[60] - 1) < 1e-6 && sizes.at(-1) < 0.15);
	assert.equal(shouts.size, 0);
});

test("whichever way the car points, the balloon is clear of the car and of the road ahead", () => {
	for (const pitch of [0, 25, 45, 52]) for (let turned = -180; turned < 180; turned += 5) {
		const tilt = (pitch * Math.PI) / 180, [x, y] = words.balloonAt(turned, tilt), angle = (turned * Math.PI) / 180;
		const ahead = [Math.sin(angle), Math.cos(angle) * Math.cos(tilt)], long = Math.hypot(...ahead), [ax, ay] = ahead.map(v => v / long);
		// The star's own edge, from its middle.
		const edge = words.burst(14, BALLOON.wide - 1, BALLOON.high - 1, 0.78).map(([px, py]) => [x + px, y - py]);
		for (const [px, py] of edge) {
			assert.ok(Math.hypot(px, py) > 3, `on the car at ${turned}, tilted ${pitch}`);
			const along = px * ax + py * ay, side = Math.abs(px * ay - py * ax);
			assert.ok(along < 5 || side > 3, `on the road ahead at ${turned}, tilted ${pitch}`);
		}
	}
});
test("words are laid out left to right round their middle", () => {
	for (const word of ["SCREECH!", "WHOOSH!"]) {
		const { strokes, wide } = words.layWord(word), xs = strokes.flat().map(([x]) => x);
		assert.ok(Math.abs(Math.min(...xs) + wide / 2) < 1e-9 && Math.abs(Math.max(...xs) - wide / 2) < 1e-9);
		assert.ok(strokes.flat().every(([, y]) => Math.abs(y) < 0.8));
	}
});

test("what stands beside the car faces the driver and is upright", () => {
	for (const turned of [0, 90, 200]) for (const pitch of [0, 0.8]) {
		const { right, up } = cars.screenAxes(turned, pitch);
		assert.ok(Math.abs(right.length() - 1) < 1e-9 && Math.abs(up.length() - 1) < 1e-9 && Math.abs(right.dot(up)) < 1e-9);
		assert.ok(right.clone().cross(up).y > 0, "its front is up, not to the ground");
	}
	// Pointing up the screen, the car's right (-X) is the screen's right. Pointing right, its back is the screen's left.
	assert.ok(cars.screenAxes(0, 0).right.x < -0.99);
	assert.ok(cars.screenAxes(90, 0).right.z > 0.99);
});
test("the car stretches speeding up and squashes braking, springs back, and a slow frame does not throw it", () => {
	const squash = new cars.Squash(), after = (seconds, accel, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) squash.update(dt, accel); return squash.value; };
	assert.ok(after(1.5, 2.5) > 0.12);
	assert.ok(after(1.5, -4) < -0.2);
	assert.ok(Math.abs(after(3, 0)) < 0.01);
	for (const dt of [0.1, 0.02]) for (let i = 0; i < 200; i++) assert.ok(Math.abs(squash.update(dt, i % 20 < 10 ? 30 : -30)) < 0.6);
});
test("speed lines grow with speed, and there are none parked or walking", () => {
	assert.equal(cars.speedLines(0), 0);
	assert.equal(cars.speedLines(1.5), 0);
	let last = 0;
	for (let speed = 2; speed <= 60; speed += 2) { const now = cars.speedLines(speed); assert.ok(now >= last); last = now; }
	assert.equal(last, cars.speedLines(40));
});

test("the car stays inside its bounds however it is driven, and lets go of all it made", () => {
	const drawn = [], pen = new Proxy({}, { get: (_t, key) => (...args) => { drawn.push([key, args]); }, set: () => true });
	global.OffscreenCanvas = class { constructor(width, height) { Object.assign(this, { width, height }); } getContext() { return pen; } };
	const made = new Set(), gone = new Set();
	const car = comic.createCar();
	assert.ok(drawn.length > 100);
	car.group.traverse(({ geometry, material }) => { if (geometry) { made.add(geometry).add(material); if (material.map) made.add(material.map); } });
	for (const thing of made) thing.addEventListener("dispose", () => gone.add(thing));
	const { min, max } = car.bounds;
	assert.ok(max.x - min.x < 60 && max.z - min.z < 60, "the canvas would be big");
	// To the last tip of what is drawn, with the balloon on its bounce.
	const roomy = car.bounds.clone().expandByScalar(1.8), at = new THREE.Vector3(), matrix = new THREE.Matrix4();
	for (const [speed, accel] of [[0, 0], [15, -4], [30, 0], [30, 3]]) for (const onScreen of [0, 77, 200, 301]) {
		for (let t = 0; t < 6; t += 0.08) {
			car.update(0.08, speed, { accel: t > 5 ? 0 : accel, turn: 20, onScreen });
			if (Math.floor(t / 0.08) % 6) continue;
			car.group.updateMatrixWorld(true);
			car.group.traverse(mesh => {
				if (!mesh.isMesh || !mesh.visible) return;
				const corners = mesh.geometry.getAttribute("position");
				for (let copy = 0; copy < (mesh.count ?? 1); copy++) for (let i = 0; i < corners.count; i += 7) {
					at.fromBufferAttribute(corners, i);
					if (mesh.isInstancedMesh) { mesh.getMatrixAt(copy, matrix); at.applyMatrix4(matrix); }
					assert.ok(roomy.containsPoint(at.applyMatrix4(mesh.matrixWorld)), `${at.toArray()} at ${speed} m/s, ${accel}, turned ${onScreen}`);
				}
			});
		}
	}
	car.dispose();
	for (const thing of made) assert.ok(gone.has(thing), `${thing.type ?? "picture"} was not let go`);
	delete global.OffscreenCanvas;
});

test("what the driver reads is plain", () => {
	assert.doesNotMatch(comicInfo.name + comicInfo.description, /[\u2013\u2014]/);
	assert.equal(comicInfo.light, "clock");
});
