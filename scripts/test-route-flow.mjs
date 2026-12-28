// Drives the whole App without a screen: real route, guidance and trip code, with a very small stand-in for React, a clock moved by
// hand, routes that arrive when the test says so, and stand-ins for everything drawn. For what happens when things overlap: a missed
// turn while a stop is looked up, a stop added while a new route is on its way, no signal, the end of a trip.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test, { afterEach, mock } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(done => setImmediate(done)); };

afterEach(() => { mock.timers.reset(); mock.restoreAll(); });

let current;
/** One component: hooks keep their place in `slots`, a changed state renders again, and effects run after each render. */
function mountComponent(body) {
	const slots = [];
	let at = 0, dirty = false, value, pending = [];
	const changed = (a, b) => !a || !b || a.length !== b.length || a.some((item, i) => !Object.is(item, b[i]));
	const slot = make => { const i = at++; return slots[i] ??= make(); };
	const effect = (fn, deps) => { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.deps = deps; pending.push(() => { s.stop?.(); s.stop = fn() ?? undefined; }); } };
	const memo = (fn, deps) => { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.value = fn(); s.deps = deps; } return s.value; };
	const hooks = {
		useState(initial) {
			const s = slot(() => {
				const s = { value: typeof initial === "function" ? initial() : initial };
				s.set = next => { const v = typeof next === "function" ? next(s.value) : next; if (Object.is(v, s.value)) return; s.value = v; if (!dirty) { dirty = true; queueMicrotask(render); } };
				return s;
			});
			return [s.value, s.set];
		},
		useRef: initial => slot(() => ({ current: initial })),
		useCallback: (fn, deps) => memo(() => fn, deps),
		useMemo: memo, useEffect: effect, useLayoutEffect: effect,
		useSyncExternalStore: (_, get) => get(),
	};
	function render() {
		dirty = false; at = 0; current = hooks;
		value = body({});
		const run = pending; pending = [];
		run.forEach(effect => effect());
	}
	render();
	return { get value() { return value; }, unmount() { slots.forEach(s => s.stop?.()); } };
}
const React = new Proxy({}, { get: (_, name) => name === "__esModule" ? true : name === "default" ? React : name === "Fragment" ? "Fragment" : name === "createElement" ? (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(9) }) : name === "memo" ? c => c : (...args) => current[name](...args) });

/** Hooks and their helpers that run for real; every other hook does nothing, and every component is only its name and its props. */
const REAL_HOOKS = ["useNavigation", "useRoute", "useRemoteDestination"];
function loadApp(stubs) {
	const loaded = new Map();
	const load = path => {
		if (loaded.has(path)) return loaded.get(path).exports;
		const js = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
		const module = { exports: {} };
		loaded.set(path, module);
		const localRequire = name => {
			if (name === "react") return React;
			const key = Object.keys(stubs).find(key => name.endsWith(key));
			if (key) return stubs[key];
			if (name.startsWith("@mui/icons-material/")) return { __esModule: true, default: basename(name) };
			if (name === "@mui/material") return new Proxy({ useTheme: () => ({ palette: { mode: "light", primary: { main: "#000" } } }), alpha: color => color }, { get: (own, key) => own[key] ?? key });
			if (!name.startsWith(".")) return require(name);
			if (name.endsWith(".webp")) return "";
			if (/\/components\//.test(name)) return new Proxy({}, { get: (_, key) => key === "__esModule" ? true : key === "default" ? basename(name) : key });
			if (/\/(hooks|contexts)\//.test(name) && !REAL_HOOKS.includes(basename(name))) return new Proxy({}, { get: (_, key) => key === "__esModule" ? true : () => undefined });
			const target = resolve(dirname(path), name);
			return load([target, target + ".ts", target + ".tsx"].find(file => existsSync(file) && !file.endsWith("lib")));
		};
		new Function("require", "module", "exports", "process", js)(localRequire, module, module.exports, { env: { MAPBOX_TOKEN: "token" }, platform: "linux", arch: "x64" });
		return module.exports;
	};
	return load(resolve(root, "src/App.tsx")).default;
}

/** A route along the points, with an arrival at each stop. `via` are indexes into the points. About 81 m a step, 6 s each. */
function routeOf(points, via = [], more = {}) {
	const ends = [...via, points.length - 1];
	const seconds = n => n * 6, km = n => n * 0.0806;
	const maneuvers = ends.flatMap((end, leg) => {
		const start = leg ? ends[leg - 1] : 0;
		return [
			{ type: "depart", instruction: `Drive leg ${leg + 1}`, begin_shape_index: start, time: seconds(end - start), length: km(end - start) },
			{ type: "arrive", instruction: "You have arrived", begin_shape_index: end, time: 0, length: 0 },
		];
	});
	return { coords: points, maneuvers, congestion: points.slice(1).map(() => "low"), incidents: [], closures: [], ...more };
}
const STEP = 0.001;
const east = (from, to, lat = -43.5) => Array.from({ length: to - from + 1 }, (_, i) => [Number((172.5 + (from + i) * STEP).toFixed(6)), lat]);
const at = (step, lat = -43.5) => [172.5 + step * STEP, lat];
const HOME = at(100);

/** What outlives the app: the car's files, its storage, and the relay with what the phone has sent. `power` off: the car is dead. */
function carWith(relay = null) {
	const car = { storage: new Map(), trip: null, route: null, kept: [], relay, done: [], signal: true, diskFull: false };
	const copy = value => JSON.parse(JSON.stringify(value));
	car.remote = {
		fetch: async () => car.signal && car.relay ? copy(car.relay) : null,
		done: async id => { if (!car.signal) return; car.done.push(id); if (car.relay?.id === id) car.relay = null; },
		kept: async () => copy(car.kept),
		keep: async item => { if (car.diskFull) throw new Error("ENOSPC"); car.kept = [...car.kept.filter(other => other.id !== item.id), copy(item)]; },
		drop: async id => { car.kept = car.kept.filter(item => item.id !== id); },
	};
	car.tripRoute = { trip: () => car.trip, saveTrip: async text => { car.trip = text; }, read: async () => car.route, save: async text => { car.route = text; }, clear: async () => { car.route = null; } };
	return car;
}
function start({ saved, status = "fix", car, pos = at(0), splash = false } = {}) {
	mock.timers.reset();
	mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_800_000_000_000 });
	const kept = car?.storage ?? new Map();
	if (saved) kept.set("brava-active-trip", JSON.stringify({ savedAt: Date.now(), ...saved }));
	globalThis.localStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: key => kept.delete(key) };
	const listeners = new EventTarget();
	globalThis.window = { addEventListener: listeners.addEventListener.bind(listeners), removeEventListener: listeners.removeEventListener.bind(listeners), dispatchEvent: listeners.dispatchEvent.bind(listeners), location: { search: "" }, setTimeout: (...a) => setTimeout(...a), clearTimeout: id => clearTimeout(id), setInterval: (...a) => setInterval(...a), clearInterval: id => clearInterval(id), electronRemote: car?.remote, electronTripRoute: car?.tripRoute };
	globalThis.requestAnimationFrame = () => 0;
	globalThis.cancelAnimationFrame = () => {};
	globalThis.document = { querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, addEventListener() {} }) };
	const fetches = [];
	mock.method(globalThis, "fetch", url => new Promise((done, fail) => fetches.push({ url: String(url), done: body => done(Response.json(body)), fail: () => fail(new Error("offline")) })));

	const sources = new Map(), layers = new Map(), taps = new EventTarget(), handlers = new Map();
	const map = {
		isStyleLoaded: () => true, getSource: id => sources.get(id), getLayer: id => layers.get(id),
		addSource: (id, source) => sources.set(id, { ...source, setData(data) { this.data = data; } }),
		addLayer: layer => layers.set(layer.id, layer), setPaintProperty() {}, removeLayer: id => layers.delete(id), removeSource: id => sources.delete(id),
		on: (type, fn) => handlers.set(type, [...(handlers.get(type) ?? []), fn]), off: (type, fn) => handlers.set(type, (handlers.get(type) ?? []).filter(item => item !== fn)),
		getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }),
		queryRenderedFeatures: (_, { target, layers: names } = {}) => target && map.poi ? [map.poi] : names && map.under?.layer === names[0] ? [map.under.feature] : [],
		getZoom: () => 15,
	};
	/** Every request for a route, answered by the test. */
	const asked = [];
	const ask = kind => (origin, end, ...rest) => new Promise((done, fail) => {
		const [stops, , , options] = kind === "live" ? rest : [rest[1], 0, 0, rest[3]];
		asked.push({ kind, origin, end, stops: stops ?? [], options, answer: routes => done(kind === "one" ? routes : [routes].flat()), fail: (message, more) => fail(Object.assign(new Error(message ?? "Network error"), more)) });
	});
	const said = [];
	let fix;
	const gps = { status };
	const shown = { splashGone: !splash };
	const nothing = () => {};
	const announce = text => said.push(text), readAloud = nothing;
	const guidance = { announce, readAloud, finish: text => said.push(text), reachedStop: text => said.push(text), muted: false, silent: null, supported: true, engine: "natural" };
	const never = { notices: [], stats: {}, recordFix: nothing, seedHeat: nothing, dismissNotice: nothing };
	const trips = [];
	const App = loadApp({
		"mapbox-gl": { __esModule: true, default: { Marker: class { constructor() { this.element = { setAttribute: nothing }; } setLngLat() { return this; } setPopup() { return this; } addTo() { return this; } remove() {} getElement() { return this.element; } }, Popup: class { setText() { return this; } } } },
		"startPosition": { readStart: () => ({ position: pos, heading: 90, known: true }) },
		"lib/usePersistentState": { isBool: () => true, usePersistentState: (_, initial) => current.useState(initial) },
		"lib/gameModes": { GAME_MODE_KEY: "", initialGameMode: () => "off", isGameMode: nothing },
		"lib/mapTapZone": { isUsableMapPoint: () => true },
		"lib/routing": { getRoute: ask("one"), getRoutes: ask("several") },
		"lib/mapboxDirections": { getMapboxRoutes: ask("live") },
		"lib/mapStyle": { LOOK_EVENT: "look", routeColour: () => "#00f", setMapLook: nothing, showGlobeLayers: nothing, applyDetail: nothing, applyNight: nothing, presetFor: nothing, setCloudsVisible: nothing, setLightPreset: nothing, resolveWeather: () => ({ effect: {} }) },
		"lib/heatmapLayer": { HEATMAP_KEY: "", HEATMAP_LAYER_ID: "heat" },
		"ThemeContext": { useThemeMode: () => ({ period: "day", updatePosition: nothing }) },
		"contexts/KeyboardContext": { useKeyboardActions: () => ({ hideKeyboard: nothing }) },
		"contexts/ProfileContext": { useProfiles: () => ({ active: { id: "a", name: "A" }, profiles: [], inService: false }) },
		"hooks/useMapbox": { useMapbox: () => ({ mapRef: current.useRef(map), mapLoaded: true, styleReady: true }) },
		"hooks/useSimulation": { useSimulation: () => ({ startSimulation: nothing, stopSimulation: nothing }) },
		"hooks/useCameraMode": { useCameraMode: () => ({ cameraMode: "following", orientation: "heading", showOverview: nothing, resumeFollowing: nothing, toggleOrientation: nothing }) },
		"hooks/useCameraPadding": { useCameraPadding: () => ({}) },
		"hooks/usePuckPosition": { usePositionPuck: () => ({ updatePuck: nothing, startRoute: nothing, endRoute: nothing, smoothLocate: nothing, syncPuck: nothing, puckPosition: nothing }) },
		"hooks/useGlobeShowcase": { useGlobeShowcase: () => ({ approachIfAway: () => false, cameraAway: () => false }) },
		"hooks/useGps": { useGps: run => { fix = run; return gps; } },
		"hooks/useLookLive": { useLookLive: nothing },
		"hooks/useExploration": { useExploration: () => never },
		"hooks/useDrives": { useDrives: () => ({ ...never, trips, loaded: true }) },
		"hooks/usePacman": { usePacman: () => never, isSoundSetting: nothing },
		"hooks/useService": { useServiceLog: () => ({ record: nothing }), useServiceReminders: () => [] },
		"hooks/useFreeDriveLimit": { useFreeDriveLimit: () => ({ recordFix: nothing, limit: null }) },
		"hooks/useRouteHazards": { useRouteHazards: () => trips },
		"hooks/useSpokenNavigation": { useSpokenNavigation: () => guidance },
		"hooks/useOnline": { useOnline: () => true },
		"hooks/useSplash": { useSplash: () => shown.splashGone },
		"hooks/useDeadReckoning": { useDeadReckoning: () => false },
	});
	const view = mountComponent(App);
	const all = (node = view.value) => !node || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(child => all(child ?? null)) : [node, ...(node.children ?? []).flatMap(child => all(child ?? null)), ...all(node.props?.action ?? null)];
	const find = type => all().find(node => node.type === type);
	const text = node => typeof node === "string" ? node : Array.isArray(node) ? node.map(text).join("") : node?.children?.map(text).join("") ?? "";
	const app = {
		asked, said, fetches, map, find, kept, shown,
		drive: async (pos, { speed = 14, heading = 90 } = {}) => { mock.timers.tick(1000); fix(pos, heading, speed, Date.now()); await settle(); },
		wait: async ms => { mock.timers.tick(ms); await settle(); },
		latest: () => asked[asked.length - 1],
		busy: () => all().some(node => node.type === "Alert" && /Calculating/.test(text(node))),
		notices: () => all().filter(node => node.type === "QuietNotice").map(text),
		button: label => all().find(node => node.type === "DriveButton" && (node.props["aria-label"] === label || text(node) === label)),
		says: words => all().some(node => text(node).includes(words)),
		choose: (coords, name = "Shop", ...rest) => find("MapControls").props.onSearchSelect(coords, name, ...rest),
		press: type => handlers.get(type) ?? [],
		drawn: () => sources.get("route")?.data.geometry.coordinates,
		stopNames: () => JSON.parse(kept.get("brava-active-trip") ?? "null")?.stops.map(stop => stop.name),
		online: async () => { listeners.dispatchEvent(new Event("online")); await settle(); },
		close() { view.unmount(); },
	};
	return app;
}
/** Under way to HOME along the straight road. */
async function underWay(route = routeOf(east(0, 100)), car) {
	const app = start({ car });
	await app.drive(at(0), { speed: 0 });
	const chosen = app.choose(HOME, "Home, 1 Some Street");
	app.latest().answer(route);
	await chosen; await settle();
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	for (let i = 1; i <= 10; i++) await app.drive(at(i));
	assert.ok(app.find("TripInfoCard"));
	return app;
}
/** Off to the north of the road, so that a new route is asked for. */
const leave = async app => { const before = app.asked.length; for (let i = 0; i < 12 && app.asked.length === before; i++) await app.drive(at(12 + i, -43.498)); assert.equal(app.asked.length, before + 1, "asked for a new route"); return app.latest(); };
const SIDE = [at(20), at(20, -43.51)], STOP = at(20, -43.505);
const viaStop = (from, lat = -43.5) => { const road = east(from, 20, lat), side = [at(20, -43.501), at(20, -43.503), STOP, at(20, -43.503), at(20, -43.501)]; const points = [...road, ...side, ...east(20, 100)]; return routeOf(points, [road.length + 2]); };

test("a missed turn does not cancel a stop being looked up, and the banner goes away", async () => {
	const app = await underWay();
	const chosen = app.choose(STOP);
	const search = app.latest();
	const reroute = await leave(app);
	search.answer(viaStop(10));
	await chosen; await settle();
	assert.equal(app.find("ConfirmNavDialog").props.placeName, "Shop");
	reroute.answer(routeOf([at(22, -43.498), ...east(24, 100)]));
	await settle();
	assert.equal(app.busy(), false);
	assert.deepEqual(app.drawn()[0], viaStop(10).coords[0], "the stop being looked at is still the line on the map");
	app.close();
});

test("ending the route while a stop is being looked up clears the banner, and the search is told", async () => {
	const app = await underWay();
	const chosen = app.choose(STOP).then(() => "closed", () => "still open");
	await settle();
	assert.equal(app.busy(), true);
	app.find("TripInfoCard").props.onEndNav();
	await settle();
	assert.equal(app.busy(), false);
	app.latest().answer(viaStop(10));
	assert.equal(await chosen, "still open");
	await settle();
	assert.equal(app.find("ConfirmNavDialog"), undefined);
	app.close();
});

test("a new route still on its way cannot take an added stop out again", async () => {
	const app = await underWay();
	const chosen = app.choose(STOP);
	app.latest().answer(viaStop(10));
	await chosen; await settle();
	const reroute = await leave(app);
	await app.drive(at(11)); // Back beside where the stop's route starts, so that it is taken as it is.
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	reroute.answer(routeOf(east(11, 100)));
	await settle();
	assert.deepEqual(app.drawn(), viaStop(10).coords.slice(0, 14));
	assert.deepEqual(app.stopNames(), ["Shop"]);
	app.close();
});

test("an offer of a faster road is dropped when a stop is added", async () => {
	const app = await underWay();
	await app.wait(90_000);
	app.latest().answer(routeOf([at(10), at(10, -43.52), ...east(12, 100, -43.52), HOME], [], { legSeconds: [60] }));
	await settle();
	assert.ok(app.find("FasterRouteOffer"));
	const chosen = app.choose(STOP);
	app.latest().answer(viaStop(10));
	await chosen; await settle();
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	assert.ok(app.find("NextStopCard"));
	assert.equal(app.find("FasterRouteOffer"), undefined);
	app.close();
});

test("routes asked for on the move say how fast and which way the car is going", async () => {
	const app = await underWay();
	void app.choose(STOP).catch(() => {});
	assert.deepEqual({ ...app.latest().options }, { avoid: [], speedMs: 14, headingDeg: 90 });
	app.close();
});

test("a stop accepted after driving past its turn gets a route from here, on the old route until it comes", async () => {
	const app = await underWay();
	const chosen = app.choose(STOP);
	const shown = viaStop(10);
	app.latest().answer(shown);
	await chosen; await settle();
	// The stop's route comes back along this road too, but the car has not been to the stop.
	for (let i = 11; i <= 27; i++) await app.drive(at(i));
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	const fresh = app.latest();
	assert.equal(fresh.kind, "one");
	assert.deepEqual(fresh.stops, [STOP]);
	assert.equal(fresh.options.headingDeg, 90);
	assert.equal(app.find("NextStopCard"), undefined, "the stop is not on the trip before the route to it is");
	assert.equal(app.busy(), true);
	const route = routeOf([...east(27, 30), STOP, ...east(30, 100)], [4]);
	fresh.answer(route);
	await settle();
	assert.deepEqual(app.drawn(), route.coords.slice(0, 5));
	assert.deepEqual(app.stopNames(), ["Shop"]);
	assert.equal(app.busy(), false);
	app.close();
});

test("a destination accepted after driving on is started, and a route from here asked for at once", async () => {
	const app = start();
	await app.drive(at(0));
	const chosen = app.choose(at(20, -43.52), "Beach");
	app.latest().answer(viaStop(0));
	await chosen; await settle();
	for (let i = 1; i <= 5; i++) await app.drive(at(i, -43.498));
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	assert.equal(app.asked.length, 2);
	assert.deepEqual(app.latest().origin, at(5, -43.498));
	const route = routeOf(east(5, 30, -43.498));
	app.latest().answer(route);
	await settle();
	assert.deepEqual(app.drawn(), route.coords);
	assert.deepEqual(app.said, []);
	app.close();
});

test("with no answer, the stop is added with the route that was shown", async () => {
	const app = await underWay();
	const chosen = app.choose(STOP);
	app.latest().answer(viaStop(10));
	await chosen; await settle();
	for (let i = 11; i <= 28; i++) await app.drive(at(i));
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	app.latest().fail();
	await settle();
	assert.deepEqual(app.stopNames(), ["Shop"]);
	assert.deepEqual(app.drawn(), viaStop(10).coords.slice(0, 14));
	app.close();
});

test("ending the trip while a stop is being added leaves nothing behind", async () => {
	const app = await underWay();
	const chosen = app.choose(STOP);
	app.latest().answer(viaStop(10));
	await chosen; await settle();
	for (let i = 11; i <= 28; i++) await app.drive(at(i));
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	app.find("TripInfoCard").props.onEndNav();
	app.latest().answer(viaStop(28));
	await settle();
	assert.equal(app.find("TripInfoCard"), undefined);
	assert.equal(app.drawn(), undefined);
	assert.equal(app.busy(), false);
	assert.equal(app.kept.get("brava-active-trip"), undefined);
	app.close();
});

test("off the route with no signal: said once, one quiet notice, gone when a route arrives", async () => {
	const app = await underWay();
	(await leave(app)).fail();
	await settle();
	for (let tries = 0; tries < 2; tries++) {
		const before = app.asked.length;
		for (let i = 0; i < 70 && app.asked.length === before; i++) await app.drive(at(20 + i / 10, -43.49));
		assert.equal(app.busy(), false, "a retry does not flash the banner");
		app.latest().fail();
		await settle();
	}
	assert.deepEqual(app.said, ["Rerouting."]);
	assert.equal(app.notices().length, 1);
	assert.match(app.notices()[0], /No new route yet/);
	const before = app.asked.length;
	for (let i = 0; i < 70 && app.asked.length === before; i++) await app.drive(at(30, -43.49));
	app.latest().answer(routeOf([at(30, -43.49), ...east(31, 100)]));
	await settle();
	assert.deepEqual(app.notices(), []);
	app.close();
});

for (const how of ["another route is started", "the trip ends"]) test(`an error about the last request goes when ${how}`, async () => {
	const app = await underWay();
	const chosen = app.choose(STOP);
	app.latest().answer(viaStop(10));
	await chosen; await settle();
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	app.find("NextStopCard").props.onOpen();
	await settle();
	app.find("StopsEditor").props.onChange(app.find("StopsEditor").props.places.slice(1));
	await settle();
	app.find("StopsEditor").props.onApply();
	app.latest().fail();
	await settle();
	assert.ok(app.says("Could not change the stops"));
	if (how === "the trip ends") { app.find("StopsEditor").props.onCancel(); await settle(); app.find("TripInfoCard").props.onEndNav(); }
	else (await leave(app)).answer(viaStop(15, -43.498));
	await settle();
	assert.equal(app.says("Could not"), false);
	app.close();
});

test("traffic still updates after a stop has been reached, without starting guidance again", async () => {
	const app = await underWay();
	const chosen = app.choose(STOP);
	app.latest().answer(viaStop(10));
	await chosen; await settle();
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	for (let i = 11; i <= 20; i++) await app.drive(at(i));
	await app.drive(at(20, -43.503), { heading: 180 }); await app.drive(STOP, { heading: 180, speed: 0 });
	assert.ok(app.find("ReachedStopCard"));
	await app.drive(at(20, -43.503), { heading: 0 }); await app.drive(at(20, -43.501), { heading: 0 });
	for (let i = 20; i <= 40; i++) await app.drive(at(i));
	const steps = app.find("NavigationCard").props;
	const before = app.asked.length;
	await app.wait(120_000);
	const live = app.asked.slice(before).filter(item => item.kind === "live");
	assert.ok(live.length);
	assert.deepEqual(live[0].stops, []);
	assert.deepEqual(live[0].origin, at(40));
	const fresh = routeOf(east(40, 100), [], { closures: [{ start: 30, end: 32 }], trafficDelaySeconds: 700 });
	fresh.maneuvers[0].time *= 3;
	for (const request of live) request.answer(fresh);
	await settle();
	const after = app.find("NavigationCard").props;
	assert.equal(after.currentStep, steps.currentStep);
	assert.equal(after.distanceToNextM, steps.distanceToNextM);
	assert.ok(after.maneuvers[after.currentStep].time > steps.maneuvers[steps.currentStep].time * 2.9);
	assert.deepEqual(app.drawn(), viaStop(10).coords, "the same line");
	assert.match(app.find("RouteAlerts").props.alerts[0].detail, /2\.4 km/);
	app.close();
});

test("traffic with no answer for a while says so", async () => {
	const app = await underWay();
	for (let i = 0; i < 3; i++) {
		await app.wait(120_000);
		app.asked.filter(item => item.kind === "live").forEach(item => item.fail());
		await settle();
	}
	assert.equal(app.find("RouteAlerts").props.alerts[0].kind, "stale");
	app.close();
});

test("a route worked out offline becomes a live one when Mapbox answers", async () => {
	const app = await underWay(routeOf(east(0, 100), [], { offline: true }));
	await app.online();
	const live = app.latest();
	assert.equal(live.kind, "live");
	live.answer(routeOf(east(10, 100), [], { closures: [{ start: 20, end: 22 }] }));
	await settle();
	assert.deepEqual(app.drawn(), east(10, 100));
	assert.equal(app.find("RouteAlerts").props.alerts[0].kind, "closure");
	app.close();
});

test("the detour is measured against what is left of the trip, not the whole of the step", async () => {
	const app = await underWay();
	for (let i = 11; i <= 60; i++) await app.drive(at(i));
	const chosen = app.choose(at(70, -43.52));
	const longer = routeOf([...east(60, 100)]);
	longer.maneuvers[0].time = 40 * 6 + 600;
	app.latest().answer(longer);
	await chosen; await settle();
	assert.equal(app.find("ConfirmNavDialog").props.detour, "+10 min detour");
	app.close();
});

test("the route to a place on the map does not wait for its name, and a new press takes over", async () => {
	const app = await underWay();
	const point = { x: 5, y: 5, dist: () => 0 };
	const hold = async (lngLat) => { for (const run of app.press("mousedown")) run({ originalEvent: { button: 0 }, lngLat, point }); await app.wait(400); await app.drive(at(11)); await app.wait(400); };
	const before = app.asked.length;
	await hold({ lng: 172.52, lat: -43.505 });
	assert.equal(app.asked.length, before + 1, "a fix does not end the press, and the route is asked for at once");
	assert.equal(app.busy(), true);
	const first = app.latest();
	await hold({ lng: STOP[0], lat: STOP[1] });
	assert.equal(app.asked.length, before + 2);
	app.latest().answer(viaStop(10));
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.placeName, "Dropped pin");
	first.fail();
	await settle();
	assert.deepEqual(app.notices(), [], "the one replaced has nothing to say");
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	app.fetches.at(-1).done({ features: [{ properties: { name: "Cafe", feature_type: "poi", mapbox_id: "cafe" } }] });
	await settle();
	assert.deepEqual(app.stopNames(), ["Cafe"], "the name can come after setting off");
	app.close();
});

test("opening hours are added to the card when they come", async () => {
	const app = start();
	await app.drive(at(0), { speed: 0 });
	const chosen = app.choose(HOME, "Shop", HOME, { mapboxId: "shop", address: "1 Some Street" });
	app.latest().answer(routeOf(east(0, 100)));
	await chosen; await settle();
	assert.equal(app.find("ConfirmNavDialog").props.details.hours, undefined);
	app.fetches.at(-1).done({ opening_hours: "Mo-Fr 09:00-17:00" });
	await settle();
	assert.deepEqual({ ...app.find("ConfirmNavDialog").props.details }, { mapboxId: "shop", address: "1 Some Street", hours: "Mo-Fr 09:00-17:00" });
	app.close();
});

const TRIP = { coords: HOME, buildingCoords: HOME, name: "Home, 1 Some Street", stops: [] };
test("a trip resumed without signal says what it is waiting for, tries again quietly, and can be cancelled", async () => {
	const app = start({ saved: TRIP });
	await settle();
	app.latest().fail();
	await settle();
	assert.ok(app.says("Carry on to Home") && app.says("Waiting for signal"));
	await app.wait(10_000);
	assert.equal(app.asked.length, 2);
	assert.equal(app.busy(), false, "quietly");
	app.latest().fail();
	await settle();
	await app.online();
	assert.equal(app.asked.length, 3, "at once when back online");
	app.button("Cancel").props.onClick();
	app.latest().answer(routeOf(east(0, 100)));
	await settle();
	assert.equal(app.find("ConfirmNavDialog"), undefined);
	assert.equal(app.kept.get("brava-active-trip"), undefined);
	await app.wait(60_000);
	assert.equal(app.asked.length, 3);
	app.close();
});

test("a trip with no road to it is not asked for again and again", async () => {
	const app = start({ saved: TRIP });
	await settle();
	app.latest().fail("No drivable route was found for this location.");
	await settle();
	await app.wait(60_000);
	assert.equal(app.asked.length, 1);
	assert.match(app.notices()[0], /Could not carry on to Home/);
	app.close();
});

test("no road according to the offline maps alone is not final: the trip waits for signal, and a kept place is kept", async () => {
	const NO_ROAD = ["No drivable route was found for this location.", { onlyOffline: true }];
	let app = start({ saved: TRIP });
	await settle();
	app.latest().fail(...NO_ROAD);
	await settle();
	assert.ok(app.says("Waiting for signal"));
	await app.online();
	assert.equal(app.asked.length, 2);
	app.close(); mock.restoreAll();

	const car = carWith();
	car.kept = [{ id: "s1", name: "Bach", coords: CAFE, stops: [] }];
	app = start({ car });
	await app.drive(at(0), { speed: 0 });
	app.latest().fail(...NO_ROAD);
	await settle();
	assert.equal(car.kept.length, 1);
	assert.ok(!app.says("Could not get to Bach"));
	await app.wait(60_000);
	assert.ok(app.asked.length > 1, "asked for again");
	app.close();
});

test("choosing somewhere else takes over from a trip waiting for signal", async () => {
	const app = start({ saved: TRIP });
	await settle();
	app.latest().fail();
	await settle();
	await app.wait(10_000);
	const resumed = app.latest();
	const chosen = app.choose(STOP);
	await settle();
	const search = app.latest();
	resumed.answer(routeOf(east(0, 100)));
	await settle();
	assert.equal(app.find("ConfirmNavDialog"), undefined);
	search.answer(viaStop(0));
	await chosen; await settle();
	assert.equal(app.find("ConfirmNavDialog").props.placeName, "Shop");
	assert.equal(app.says("Waiting for signal"), false);
	app.close();
});

test("putting the options away closes the search under them, and a closure shows even while searching", async () => {
	const app = await underWay(routeOf(east(0, 100), [], { closures: [{ start: 60, end: 62 }] }));
	const toggle = async () => { app.find("TripInfoCard").props.onToggleTools(); await settle(); };
	await toggle();
	app.find("MapControls").props.setPanel("search");
	await settle();
	assert.equal(app.find("MapControls").props.panel, "search");
	assert.ok(app.find("RouteAlerts"));
	await toggle();
	assert.equal(app.find("MapControls").props.panel, null);
	app.close();
});

test("a warning put away stays away, and the next one shows instead", async () => {
	const app = await underWay(routeOf(east(0, 100), [], { closures: [{ start: 60, end: 62 }], trafficDelaySeconds: 300 }));
	const { alerts, onDismiss } = app.find("RouteAlerts").props;
	assert.equal(alerts[0].kind, "closure");
	onDismiss(alerts[0].id);
	await settle();
	assert.equal(app.find("RouteAlerts").props.alerts[0].kind, "delay");
	const chosen = app.choose(STOP); app.latest().fail(); await chosen.catch(() => {}); await settle();
	assert.equal(app.find("RouteAlerts").props.alerts[0].kind, "delay");
	app.close();
});

test("a visit counts on arrival, not on setting off", async () => {
	const app = await underWay();
	assert.equal(app.kept.get("brava-frequent-places"), undefined);
	for (let i = 11; i <= 100; i++) await app.drive(at(i));
	assert.ok(app.says("You have arrived"));
	assert.equal(JSON.parse(app.kept.get("brava-frequent-places"))[0].visits, 1);
	app.close();
});

test("a fix does not make the dock draw itself again", async () => {
	const app = await underWay();
	const before = app.find("CarControls").props;
	await app.drive(at(11));
	const after = app.find("CarControls").props;
	assert.deepEqual(Object.keys(before).filter(key => !Object.is(before[key], after[key])), []);
	app.close();
});

test("tapping the other route on the map chooses it and stops the countdown", async () => {
	const app = start({ saved: TRIP });
	for (let i = 0; i < 6; i++) await app.drive(at(0), { speed: 0 });
	const other = routeOf(east(0, 100, -43.51));
	app.latest().answer([routeOf(east(0, 100)), other]);
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.autoConfirmSeconds, 10);
	app.map.under = { layer: "route-alternatives", feature: { properties: { index: 0 } } };
	for (const run of app.press("click")) run({ originalEvent: { button: 0 }, point: { x: 5, y: 5 }, lngLat: { lng: 172.5, lat: -43.51 } });
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.selected, 1);
	assert.equal(app.find("ConfirmNavDialog").props.autoConfirmSeconds, undefined);
	app.close();
});

/** Switched off on the way, and on again at `pos`. */
const restart = async (app, car, pos) => { app.close(); mock.restoreAll(); const next = start({ car, pos }); await settle(); await next.drive(pos, { speed: 0 }); return next; };

test("switched off and on again with no signal, guidance carries on along the route it had, until a live one comes", async () => {
	const car = carWith();
	let app = await underWay(undefined, car);
	for (let i = 11; i <= 30; i++) await app.drive(at(i));
	app = await restart(app, car, at(30, -43.5002));
	const shown = app.find("ConfirmNavDialog").props;
	assert.equal(shown.placeName, "Home, 1 Some Street");
	assert.equal(shown.autoConfirmSeconds, 10);
	assert.equal(shown.duration, "7 min", "what is left, not the whole of it");
	app.latest().fail();
	await settle();
	assert.equal(app.says("Waiting for signal"), false);
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	assert.ok(app.drawn().length <= 72 && app.drawn().at(-1)[0] === HOME[0], "from here on");
	for (let i = 31; i <= 35; i++) await app.drive(at(i));
	assert.ok(Math.abs(app.find("NavigationCard").props.distanceToNextM - 65 * 80.6) < 100);
	const before = app.asked.length;
	await app.online();
	assert.deepEqual([app.asked.length, app.latest().kind], [before + 1, "live"]);
	app.latest().answer(routeOf(east(35, 100)));
	await settle();
	assert.deepEqual(app.drawn(), east(35, 100));
	app.close();
});

test("with signal the kept route gives way to a live one before setting off, but not to one worked out offline", async () => {
	const car = carWith();
	let app = await underWay(undefined, car);
	app = await restart(app, car, at(10));
	assert.equal(app.busy(), false);
	const fresh = routeOf(east(10, 100, -43.5001));
	app.latest().answer([fresh, routeOf(east(10, 100, -43.51))]);
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.choices.length, 2);
	assert.deepEqual(app.drawn(), fresh.coords);
	app = await restart(app, car, at(10));
	const kept = app.drawn();
	app.latest().answer(routeOf(east(10, 100, -43.5001), [], { offline: true }));
	await settle();
	assert.deepEqual(app.drawn(), kept);
	app.close();
});

for (const [why, break_, pos] of [["the car is somewhere else", () => {}, at(10, -43.51)], ["it is damaged", car => { car.route = car.route.slice(0, 500); }, at(10)], ["it is empty", car => { car.route = ""; }, at(10)], ["it is from another version", car => { car.route = car.route.replace('"version":1', '"version":0'); }, at(10)], ["it is for another trip", car => { car.route = car.route.replace('"end":[172.6', '"end":[172.7'); }, at(10)]]) test(`a kept route is left alone when ${why}`, async () => {
	const car = carWith();
	let app = await underWay(undefined, car);
	assert.ok(car.route);
	break_(car);
	app = await restart(app, car, pos);
	assert.equal(app.find("ConfirmNavDialog"), undefined);
	app.latest().answer(routeOf(east(10, 100)));
	await settle();
	assert.ok(app.find("ConfirmNavDialog"));
	app.close();
});

test("the kept route goes with the trip", async () => {
	for (const how of ["end", "cancel"]) {
		const car = carWith();
		let app = await underWay(undefined, car);
		if (how === "cancel") { app = await restart(app, car, at(10)); app.find("ConfirmNavDialog").props.onCancel(); } else app.find("TripInfoCard").props.onEndNav();
		await settle();
		assert.equal(car.route, null);
		assert.equal(app.kept.get("brava-active-trip"), undefined);
		app.close(); mock.restoreAll();
	}
});

const CAFE = at(20, -43.502);
const viaCafe = from => { const road = east(from, 20); return routeOf([...road, at(20, -43.501), CAFE, at(20, -43.501), ...east(20, 100)], [road.length + 1]); };
async function withStop() {
	const app = await underWay();
	const chosen = app.choose(CAFE, "Cafe");
	app.latest().answer(viaCafe(10));
	await chosen; await settle();
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	return app;
}
const skip = app => app.find("NextStopCard").props.onSkip;

test("a stop driven past can be skipped with one tap", async () => {
	const app = await withStop();
	for (let i = 11; i <= 22; i++) { await app.drive(at(i)); assert.equal(skip(app), undefined, "not while still going there"); }
	assert.equal(app.latest().kind, "one", "a new route was asked for");
	app.latest().fail();
	await settle();
	for (let i = 23; i <= 26; i++) await app.drive(at(i));
	assert.ok(skip(app));
	skip(app)();
	await settle();
	assert.equal(app.find("NextStopCard").props.busy, true);
	assert.deepEqual([app.latest().stops, app.latest().end], [[], HOME]);
	app.latest().fail();
	await settle();
	assert.deepEqual(app.stopNames(), ["Cafe"], "with no answer nothing changes, and it can be tapped again");
	skip(app)();
	app.latest().answer(routeOf(east(26, 100)));
	await settle();
	assert.deepEqual(app.stopNames(), []);
	assert.equal(app.find("NextStopCard"), undefined);
	assert.deepEqual(app.drawn(), east(26, 100));
	app.close();
});

test("Skip stop goes away when the car turns back to the stop, and is not offered from afar", async () => {
	const app = await withStop();
	for (let i = 11; i <= 28; i++) await app.drive(at(i));
	assert.ok(skip(app));
	for (let i = 27; i >= 22; i--) await app.drive(at(i), { heading: 270 });
	assert.equal(skip(app), undefined);
	app.close(); mock.restoreAll();
	const far = await withStop();
	(await leave(far)).fail();
	for (let i = 12; i <= 30; i++) await far.drive(at(i, -43.49));
	assert.equal(skip(far), undefined);
	far.close();
});

const SENT = { id: "s1", name: "Cafe, 2 Some Street", lng: CAFE[0], lat: CAFE[1], stops: [] };
const card = app => app.find("SentPlaceCard");
/** Under way, with this sent from the phone and on the card. */
async function withCard(sent = SENT) {
	const car = carWith();
	const app = await underWay(undefined, car);
	car.relay = sent;
	for (let i = 11; i <= 26 && !card(app); i++) { await app.wait(1000); await app.drive(at(10)); }
	assert.equal(card(app).props.name, sent.name);
	return { app, car };
}

test("a place sent during a trip waits on a card, and becomes a stop only after two taps", async () => {
	const { app, car } = await withCard({ ...SENT, stops: [{ name: "Fuel", lng: at(15)[0], lat: at(15)[1] }] });
	const before = app.drawn();
	assert.ok(app.find("NavigationCard") && app.find("TripInfoCard"));
	await app.wait(60_000);
	assert.equal(app.find("ConfirmNavDialog"), undefined);
	assert.deepEqual([app.drawn(), car.done], [before, []], "nothing changes, and the relay still has it");
	card(app).props.onAdd();
	await settle();
	assert.deepEqual(app.latest().stops, [at(15), CAFE], "with the places it was sent by way of");
	const points = viaCafe(10);
	const both = routeOf(points.coords, [5, 12]);
	app.latest().answer(both);
	await settle();
	const preview = app.find("ConfirmNavDialog").props;
	assert.deepEqual([preview.confirmLabel, preview.autoConfirmSeconds], ["Add stop", undefined]);
	preview.onCancel();
	await settle();
	assert.ok(card(app), "not added, and not lost");
	card(app).props.onAdd();
	await settle();
	app.latest().answer(both);
	await settle();
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	assert.deepEqual(app.stopNames(), ["Fuel", SENT.name]);
	assert.deepEqual([car.done, car.relay], [["s1"], null]);
	await app.wait(60_000);
	assert.equal(card(app), undefined);
	app.close();
});

test("a place that could not be added stays on the card", async () => {
	const { app, car } = await withCard();
	card(app).props.onAdd();
	await settle();
	assert.equal(card(app).props.disabled, true, "one tap, one stop");
	app.latest().fail();
	await settle();
	assert.ok(card(app) && app.says("Network error"));
	assert.deepEqual(car.done, []);
	app.close();
});

test("dismissed, it does not come back, even if the relay could not be told", async () => {
	const { app, car } = await withCard();
	car.signal = false;
	card(app).props.onDismiss();
	await settle();
	assert.equal(card(app), undefined);
	car.signal = true;
	await app.wait(15_000);
	assert.deepEqual([card(app), car.done], [undefined, ["s1"]]);
	app.find("TripInfoCard").props.onEndNav();
	await app.wait(30_000);
	assert.equal(app.find("ConfirmNavDialog"), undefined);
	app.close();
});

test("put off, it is offered once the trip ends, after a restart too, and never starts by itself", async () => {
	const made = await withCard();
	const { car } = made;
	let { app } = made;
	card(app).props.onLater();
	await settle();
	assert.deepEqual([card(app), car.kept.length, car.relay], [undefined, 1, null]);
	// Another is sent: the first is not replaced by it.
	car.relay = { ...SENT, id: "s2", name: "Beach" };
	await app.wait(15_000);
	assert.equal(card(app).props.name, "Beach");
	card(app).props.onDismiss();
	app = await restart(app, car, at(10));
	app.find("ConfirmNavDialog").props.onConfirm();
	await app.wait(30_000);
	assert.equal(card(app), undefined);
	const asked = app.asked.length;
	app.find("TripInfoCard").props.onEndNav();
	await settle();
	assert.equal(app.asked.length, asked + 1);
	app.latest().answer(routeOf([at(10), at(20), CAFE]));
	await settle();
	const offered = app.find("ConfirmNavDialog").props;
	assert.deepEqual([offered.placeName, offered.autoConfirmSeconds], [SENT.name, undefined]);
	assert.equal(car.kept.length, 1, "until it is decided");
	offered.onConfirm();
	await settle();
	assert.equal(car.kept.length, 0);
	assert.deepEqual(app.asked.length, asked + 1);
	app.close();
});

test("put off with a full disk, it stays on the relay and is still offered later", async () => {
	const { app, car } = await withCard();
	car.diskFull = true;
	card(app).props.onLater();
	await app.wait(30_000);
	assert.deepEqual([card(app), car.done, car.relay.id], [undefined, [], "s1"]);
	app.find("TripInfoCard").props.onEndNav();
	await settle();
	app.latest().answer(routeOf([at(10), at(20), CAFE]));
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.autoConfirmSeconds, undefined);
	app.find("ConfirmNavDialog").props.onCancel();
	await app.wait(30_000);
	assert.deepEqual([app.find("ConfirmNavDialog"), car.done], [undefined, ["s1"]]);
	app.close();
});

test("with nothing under way it is offered as before, tried again quietly, and does not push aside a trip to resume", async () => {
	const car = carWith(SENT);
	let app = start({ car });
	await app.drive(at(0), { speed: 0 });
	assert.equal(app.busy(), true);
	app.latest().fail();
	await settle();
	for (let i = 0; i < 31; i++) await app.drive(at(0), { speed: 0 });
	assert.ok(app.asked.length >= 2 && app.asked.length <= 4, `${app.asked.length} requests`);
	assert.equal(app.busy(), false);
	app.latest().answer(routeOf([at(0), at(20), CAFE]));
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.autoConfirmSeconds, 10);
	assert.deepEqual(car.done, [], "not until it is decided");
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	assert.deepEqual(car.done, ["s1"]);
	app.close(); mock.restoreAll();
	const second = carWith(SENT);
	app = start({ car: second, saved: TRIP });
	await app.drive(at(0), { speed: 0 });
	app.latest().fail();
	await settle();
	await app.wait(9_000);
	assert.ok(app.says("Waiting for signal"));
	await app.online();
	app.latest().answer(routeOf(east(0, 100)));
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.placeName, TRIP.name);
	app.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	assert.equal(card(app).props.name, SENT.name);
	app.close();
});

test("a place put off with no road to it is said so once, and one that fails otherwise does not hold up the next", async () => {
	const kept = () => [{ id: "s1", name: "Island", coords: CAFE, stops: [] }];
	const car = carWith();
	car.kept = kept();
	let app = start({ car });
	await app.drive(at(0), { speed: 0 });
	app.latest().fail("No drivable route was found for this location.");
	await settle();
	assert.ok(app.says("Could not get to Island"));
	assert.equal(car.kept.length, 0, "or it would say so at every start");
	app.close(); mock.restoreAll();

	const BEACH = at(40, -43.52);
	const second = carWith({ ...SENT, id: "s2", name: "Beach", lng: BEACH[0], lat: BEACH[1] });
	second.kept = kept();
	app = start({ car: second });
	await app.drive(at(0), { speed: 0 });
	assert.deepEqual(app.latest().end, CAFE);
	app.latest().fail("Routing is unavailable");
	await settle();
	assert.deepEqual(app.latest().end, BEACH);
	app.latest().answer(routeOf([at(0), at(40), BEACH]));
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.placeName, "Beach");
	assert.equal(second.kept.length, 1, "the first is kept for later");
	app.close();
});

test("the notice about a place with no road stays up before a newer place is offered", async () => {
	const BEACH = at(40, -43.52);
	const car = carWith({ ...SENT, id: "s2", name: "Beach", lng: BEACH[0], lat: BEACH[1] });
	car.kept = [{ id: "s1", name: "Island", coords: CAFE, stops: [] }];
	const app = start({ car });
	await app.drive(at(0), { speed: 0 });
	app.latest().fail("No drivable route was found for this location.");
	await settle();
	assert.ok(app.says("Could not get to Island"));
	assert.equal(app.asked.length, 1);
	await app.wait(16_000);
	assert.deepEqual(app.latest().end, BEACH);
	app.close();
});

test("a place left on the card when the car was switched off does not start by itself the next time", async () => {
	const { app: first, car } = await withCard();
	first.close(); mock.restoreAll();
	car.trip = JSON.stringify({ over: true }); car.route = null;
	const app = start({ car, pos: at(10) });
	await app.drive(at(10), { speed: 0 });
	app.latest().answer(routeOf([at(10), at(20), CAFE]));
	await settle();
	assert.deepEqual([app.find("ConfirmNavDialog").props.placeName, app.find("ConfirmNavDialog").props.autoConfirmSeconds], [SENT.name, undefined]);
	app.close();
});

test("the countdown to carry on does not run behind the opening picture", async () => {
	const app = start({ saved: TRIP, splash: true });
	await app.drive(at(0), { speed: 0 });
	assert.equal(app.asked.length, 0);
	app.shown.splashGone = true;
	await app.drive(at(1));
	app.latest().answer(routeOf(east(1, 100)));
	await settle();
	assert.equal(app.find("ConfirmNavDialog").props.autoConfirmSeconds, 10);
	app.close();
});

test("a stop added just before the power goes is still on the trip, and a trip that has ended stays ended", async () => {
	const { app: first, car } = await withCard();
	card(first).props.onAdd();
	await settle();
	first.latest().answer(viaCafe(10));
	await settle();
	// What the browser's own storage would be left with: it writes to the disk up to a minute later.
	const behind = new Map(car.storage);
	first.find("ConfirmNavDialog").props.onConfirm();
	await settle();
	car.storage = behind;
	first.close(); mock.restoreAll();
	let app = start({ car, pos: at(10) });
	await app.drive(at(10), { speed: 0 });
	const shown = app.find("ConfirmNavDialog").props;
	assert.equal(shown.placeName, "Home, 1 Some Street");
	shown.onConfirm();
	await settle();
	assert.deepEqual(app.stopNames(), [SENT.name]);
	const ended = new Map(car.storage);
	app.find("TripInfoCard").props.onEndNav();
	await settle();
	car.storage = ended;
	app.close(); mock.restoreAll();
	app = start({ car, pos: at(10) });
	const asked = app.asked.length;
	await app.drive(at(10), { speed: 0 });
	assert.deepEqual([app.asked.length, app.find("ConfirmNavDialog")], [asked, undefined]);
	app.close();
});
