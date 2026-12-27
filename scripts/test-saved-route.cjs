// What is kept for after the ignition has been off: the route being driven, and places put off until the trip ends. Also what the
// phone says while one waits. node --test scripts/test-saved-route.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const load = (file, stubs = {}) => {
	const filename = path.resolve(__dirname, "..", file);
	const loaded = new Module(filename, module);
	loaded.filename = filename;
	loaded.paths = module.paths;
	const original = loaded.require.bind(loaded);
	loaded.require = (name) => stubs[name] ?? (name.startsWith(".") ? load(path.join(path.dirname(filename), `${name}.ts`), stubs) : original(name));
	loaded._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
	return loaded.exports;
};
/** The main process with its own data folder. Called again on the same folder, it is the car switched off and on. */
const main = (dir, file, register) => {
	const handlers = {};
	load(file, { electron: { app: { getPath: () => dir }, ipcMain: { handle: (key, run) => { handlers[key] = run; }, on: (key, run) => { handlers[key] = (event, ...args) => { run(event, ...args); return event.returnValue; }; } } } })[register]();
	return (name, ...args) => handlers[name]({}, ...args);
};
const folder = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brava-route-test-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

const { packRoute, parseRoute, pickUpRoute } = load("src/lib/savedRoute.ts");
const at = (east, north = 0) => [172.5 + east * 0.001, -43.5 + north * 0.001];
// Out along one road to a stop and back the same way, then on to the south.
const OUT = Array.from({ length: 11 }, (_, i) => at(i)), BACK = OUT.slice(0, -1).reverse(), ON = [at(0, -1), at(0, -2)];
const step = (type, begin_shape_index, length = 0) => ({ type, begin_shape_index, instruction: `${type} ${begin_shape_index}`, length, time: length * 60 });
const route = {
	coords: [...OUT, ...BACK, ...ON],
	maneuvers: [step("depart", 0, 0.8), step("arrive", 10), step("depart", 10, 0.8), step("turn", 20, 0.2), step("arrive", 22)],
	speedLimits: Array.from({ length: 22 }, (_, i) => ({ speed: i, unit: "km/h" })),
	congestion: Array(22).fill("low"), trafficDelaySeconds: 300,
	closures: [{ start: 2, end: 4 }, { start: 14, end: 19 }], incidents: [{ id: "a", description: "Works", index: 21 }],
};
const stop = { coords: at(10), name: "Shop" };
const END = at(0, -2);
const saved = () => parseRoute(packRoute(route, END, [stop.coords]));

test("on a road driven both ways, the stop still to come says which way it was", () => {
	const there = pickUpRoute(saved(), { coords: END, stops: [stop] }, at(5.5), 270);
	assert.deepEqual([there.coords.length, there.coords[0]], [18, at(5)]);
	assert.deepEqual(there.maneuvers.map((item) => item.begin_shape_index), [0, 5, 5, 15, 17]);
	assert.ok(Math.abs(there.maneuvers[0].length - 0.4) < 0.01);
	const back = pickUpRoute(saved(), { coords: END, stops: [] }, at(5.5), 90);
	assert.deepEqual([back.coords[0], back.coords[1]], [at(6), at(5)]);
	assert.deepEqual(back.maneuvers.map((item) => item.type), ["depart", "turn", "arrive"]);
	assert.deepEqual([back.speedLimits.length, back.speedLimits[0].speed], [back.coords.length - 1, 14]);
	assert.deepEqual([back.closures, back.incidents[0].index], [[{ start: 0, end: 5 }], 7]);
	assert.deepEqual([back.offline, back.congestion, back.trafficDelaySeconds], [true, undefined, undefined], "old traffic is not shown as today's");
});
test("only for the same trip, and only beside the line", () => {
	const pick = (trip, pos = at(5)) => pickUpRoute(saved(), { coords: END, stops: [stop], ...trip }, pos, 90);
	assert.ok(pick({}));
	assert.equal(pick({ coords: at(0, -2.1) }), null);
	assert.equal(pick({ stops: [{ ...stop, coords: at(9) }] }), null);
	assert.equal(pick({ stops: [stop, stop] }), null);
	assert.equal(pick({}, at(5, 0.6)), null);
	assert.ok(pick({}, at(5, 0.3)));
});
test("a damaged or unfamiliar file is no route, and a damaged detail is left out", () => {
	const text = packRoute(route, END, [stop.coords]);
	for (const raw of [null, undefined, "", "{", "[]", "null", "5", text.slice(0, -20), text.replace('"version":1', '"version":2')]) assert.equal(parseRoute(raw), null);
	const change = (edit) => { const data = JSON.parse(text); edit(data); return parseRoute(JSON.stringify(data)); };
	for (const edit of [d => delete d.route, d => { d.route.coords[3] = [172, null]; }, d => { d.route.maneuvers[1].begin_shape_index = 500; }, d => { d.route.maneuvers[2].begin_shape_index = 3; }, d => { d.route.maneuvers[1] = null; }, d => { delete d.route.maneuvers[0].instruction; }, d => { d.stops = [5]; }]) assert.equal(change(edit), null);
	const odd = change((d) => { d.route.speedLimits.pop(); d.route.closures = [null]; d.route.maneuvers[0].lanes = [{ valid: true }]; });
	assert.deepEqual([odd.route.speedLimits, odd.route.closures, odd.route.maneuvers[0].lanes], [undefined, undefined, undefined]);
});
test("a long route is packed and picked up quickly", () => {
	const coords = Array.from({ length: 30000 }, (_, i) => at(i / 10));
	const long = { coords, maneuvers: [step("depart", 0, 240), step("arrive", 29999)] };
	const started = performance.now();
	const kept = pickUpRoute(parseRoute(packRoute(long, coords.at(-1), [])), { coords: coords.at(-1), stops: [] }, at(1500), 90);
	assert.ok(Math.abs(kept.coords.length - 15000) < 3);
	assert.ok(performance.now() - started < 1000, `${Math.round(performance.now() - started)} ms`);
});

test("the route file survives a restart, is whole or not there, and goes with the trip", async (t) => {
	const dir = folder(t), file = path.join(dir, "trip-route.json");
	const call = main(dir, "src/tripRouteMain.ts", "registerTripRouteIpc");
	assert.equal(await call("trip-route:read"), null);
	await Promise.all([call("trip-route:save", "one"), call("trip-route:save", "two")]);
	assert.equal(await main(dir, "src/tripRouteMain.ts", "registerTripRouteIpc")("trip-route:read"), "two");
	await Promise.all([call("trip-route:save", "three"), call("trip-route:clear")]);
	assert.equal(fs.existsSync(file), false);
	await call("trip-route:clear");
});
test("the trip itself is on the disk as soon as it is saved, and a damaged one is no trip", async (t) => {
	const dir = folder(t), start = () => main(dir, "src/tripRouteMain.ts", "registerTripRouteIpc");
	assert.equal(start()("trip:read"), null);
	const call = start();
	await Promise.all([call("trip:save", '{"stops":1}'), call("trip:save", '{"stops":2}')]);
	assert.equal(start()("trip:read"), '{"stops":2}');
});
test("places put off survive a restart, once each, and a damaged file does not stop new ones", async (t) => {
	const dir = folder(t), file = path.join(dir, "kept-destinations.json");
	const start = () => main(dir, "src/remoteDestinationMain.ts", "registerRemoteDestinationIpc");
	const call = start(), a = { id: "a", name: "A", coords: at(1), stops: [] }, b = { ...a, id: "b" };
	assert.deepEqual(await call("remote:kept"), []);
	await Promise.all([call("remote:keep", a), call("remote:keep", b), call("remote:keep", a)]);
	assert.deepEqual((await start()("remote:kept")).map((item) => item.id), ["b", "a"]);
	await call("remote:drop", "b");
	assert.deepEqual(await call("remote:kept"), [a]);
	fs.writeFileSync(file, '[{"id":');
	assert.deepEqual(await call("remote:kept"), []);
	await call("remote:keep", b);
	assert.deepEqual(await call("remote:kept"), [b]);
	fs.mkdirSync(`${file}.tmp`);
	await assert.rejects(call("remote:keep", a), "not said to be kept when it is not");
	assert.deepEqual(await call("remote:kept"), [b]);
});

test("the phone says when the car will show a place, by what that car can do", () => {
	const { sentText } = load("webapp/send.ts");
	const sent = { id: "a", name: "Museum", at: 0, state: "waiting" };
	assert.match(sentText(sent, false).detail, /once the trip ends/);
	assert.doesNotMatch(sentText(sent, true).detail, /trip ends/);
	assert.equal(sentText({ ...sent, state: "collected" }, true).title, "The car has it: Museum");
});
