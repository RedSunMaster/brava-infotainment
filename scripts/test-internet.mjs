// Whether there is internet: a hotspot that stays connected with no signal behind it. The real store, hook, map check and offer, on a
// clock moved by hand, with a pretend internet.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test, { mock } from "node:test";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(done => setImmediate(done)); };

let current;
const React = new Proxy({}, { get: (_, name) => name === "__esModule" ? true : name === "default" ? React : name === "createElement" ? (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(9) }) : (...args) => current[name](...args) });
/** A component drawn again whenever its state, or the store it reads, changes. */
function mount(body, props) {
	const slots = [];
	let at = 0, value, pending = [];
	const slot = make => { const i = at++; return slots[i] ??= make(); };
	const hooks = {
		useState(initial) { const s = slot(() => ({ value: initial })); return [s.value, next => { if (!Object.is(next, s.value)) { s.value = next; queueMicrotask(render); } }]; },
		useRef: initial => slot(() => ({ current: initial })),
		useEffect(fn, deps) { const s = slot(() => ({})); if (!s.deps || deps.some((item, i) => !Object.is(item, s.deps[i]))) { s.deps = deps; pending.push(() => { s.stop?.(); s.stop = fn() ?? undefined; }); } },
		useSyncExternalStore(subscribe, get) { slot(() => ({ stop: subscribe(render) })); return get(); },
	};
	const page = { draws: 0, draw: () => render(), get value() { return value; }, unmount() { slots.forEach(s => s.stop?.()); } };
	function render() { page.draws++; at = 0; current = hooks; value = body(props); const run = pending; pending = []; run.forEach(effect => effect()); }
	render();
	return page;
}

/** The app on a hotspot. `signal`: "up", "none" (requests hang until they are given up on) or "refused" (they fail at once). */
async function car({ network = true, mapbox = true } = {}) {
	let clock = 100_000;
	const state = { signal: "up", mapbox };
	const asked = [], events = {};
	mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_800_000_000_000 });
	mock.method(performance, "now", () => clock);
	Object.defineProperty(globalThis, "navigator", { value: { onLine: network }, configurable: true });
	globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
	globalThis.window = { addEventListener: (name, run) => { (events[name] ??= []).push(run); }, removeEventListener() {}, dispatchEvent() {}, setTimeout: (...args) => setTimeout(...args), clearTimeout: id => clearTimeout(id), setInterval: (...args) => setInterval(...args), clearInterval: id => clearInterval(id) };
	mock.method(AbortSignal, "timeout", ms => { const abort = new AbortController(); setTimeout(() => abort.abort(new Error("timeout")), ms); return abort.signal; });
	mock.method(globalThis, "fetch", (url, init = {}) => {
		asked.push({ url: String(url), init, at: clock });
		const works = state.signal === "up" && (state.mapbox || !/mapbox/.test(url));
		if (works) return Promise.resolve(new Response("{}"));
		if (state.signal !== "none") return Promise.reject(new TypeError("Failed to fetch"));
		return new Promise((_, fail) => init.signal?.addEventListener("abort", () => fail(init.signal.reason)));
	});
	const loaded = new Map();
	const load = relative => {
		const path = resolve(root, relative);
		if (loaded.has(path)) return loaded.get(path).exports;
		const module = { exports: {} };
		loaded.set(path, module);
		const js = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
		new Function("require", "module", "exports", js)(name => {
			if (name === "react") return React;
			if (name === "@mui/material") return new Proxy({}, { get: (_, key) => key });
			if (name.endsWith("/DriveButton")) return { __esModule: true, default: "DriveButton" };
			if (name.endsWith("/mapStyle")) return { MAP_STYLE: "", applyTerrain: map => map.setTerrain({}) };
			const target = resolve(dirname(path), name);
			return load([target + ".ts", target + ".tsx"].find(existsSync));
		}, module, module.exports);
		return module.exports;
	};
	const { internet } = load("src/lib/internet.ts");
	const changes = [];
	internet.subscribe(() => changes.push([internet.online(), clock]));
	return {
		state, asked, load, internet, changes,
		join(onLine) { navigator.onLine = onLine; for (const run of events[onLine ? "online" : "offline"] ?? []) run(); },
		async pass(seconds) { for (let i = 0; i < seconds; i++) { clock += 1000; mock.timers.tick(1000); await settle(); } },
	};
}
const each = (name, run) => test(name, async () => { try { await run(); } finally { mock.timers.reset(); mock.restoreAll(); } });

for (const signal of ["none", "refused"]) each(`Spotify playing when the signal goes (${signal === "none" ? "requests hang" : "requests fail"}): offline within a minute or so, and back once the internet is`, async () => {
	const app = await car();
	app.internet.watch();
	await app.pass(60);
	assert.equal(app.internet.online(), true);
	app.state.signal = signal;
	await app.pass(90);
	assert.deepEqual(app.changes.map(([online]) => online), [false]);
	await app.pass(600);
	assert.equal(app.changes.length, 1, "it stays put");
	app.state.signal = "up";
	await app.pass(40);
	assert.deepEqual(app.changes.map(([online]) => online), [false, true]);
	await app.pass(300);
	assert.equal(app.changes.length, 2);
});

each("a short tunnel changes nothing, and nor does one good answer in a long bad patch", async () => {
	const app = await car();
	app.internet.watch();
	await app.pass(31);
	for (let tunnel = 0; tunnel < 10; tunnel++) {
		app.state.signal = "none"; app.internet.suspect();
		await app.pass(25);
		app.state.signal = "up";
		await app.pass(47);
	}
	assert.deepEqual(app.changes, []);
	app.state.signal = "refused"; app.internet.suspect();
	await app.pass(60);
	assert.equal(app.internet.online(), false);
	app.internet.reached(); // One answer slips through.
	await app.pass(60);
	assert.equal(app.changes.length, 1, "still offline");
});

each("nothing is asked while nothing needs to know, or while Spotify's own requests are answered", async () => {
	const app = await car();
	await app.pass(3600);
	assert.equal(app.asked.length, 0);
	const stop = app.internet.watch();
	for (let i = 0; i < 100; i++) { await app.pass(4); app.internet.reached(); }
	assert.equal(app.asked.length, 0);
	await app.pass(3600);
	assert.ok(app.asked.length <= 120, `${app.asked.length} in an hour of the in-app player`);
	stop();
	const before = app.asked.length;
	await app.pass(3600);
	assert.ok(app.asked.length - before <= 1);
});

each("a run of failing requests is one look every ten seconds at most, and a check says nothing about the driver", async () => {
	const app = await car({ mapbox: false });
	for (let i = 0; i < 600; i++) { app.internet.suspect(); app.internet.suspect(); await app.pass(0.1); }
	await app.pass(1);
	assert.equal(app.internet.online(), true, "one service being down is not offline");
	const looks = app.asked.filter(item => /mapbox/.test(item.url));
	for (let i = 1; i < looks.length; i++) assert.ok(looks[i].at - looks[i - 1].at >= 10_000);
	assert.ok(looks.length >= 2);
	for (const { url, init } of app.asked) {
		assert.match(url, /^https:\/\/api\.(mapbox|spotify)\.com\/$/);
		assert.equal(init.method, "HEAD");
		assert.equal(init.credentials, "omit");
		assert.equal(init.referrerPolicy, "no-referrer");
		assert.equal(init.headers, undefined);
		assert.equal(init.body, undefined);
	}
});

each("with no network at all it is offline at once and nothing is asked; joining one is online at the first answer", async () => {
	const app = await car();
	app.internet.watch();
	app.join(false);
	assert.equal(app.internet.online(), false);
	await app.pass(600);
	assert.equal(app.asked.length, 0);
	app.join(true);
	await settle();
	assert.equal(app.internet.online(), true);
	// A hotspot with nothing behind it from the start.
	app.join(false);
	app.state.signal = "refused";
	app.join(true);
	await app.pass(120);
	assert.equal(app.internet.online(), false);
	assert.equal(app.changes.length, 3, "no flicker");
	app.state.signal = "up";
	await app.pass(30);
	assert.equal(app.internet.online(), true);
});

each("the offer for the downloaded copy shows with the hotspot still connected, and goes when the internet is back", async () => {
	const app = await car();
	const Offer = app.load("src/components/OfflineOffer.tsx").default;
	const tracks = [{ path: "/1", name: "Band - One" }, { path: "/2", name: "Band - Two" }];
	let played;
	const page = mount(Offer, { local: { playlists: [{ name: "Trip", downloadId: "d", source: { kind: "playlist", id: "p", name: "Trip" }, tracks }] }, localMode: false, playing: true, contextUri: "spotify:playlist:p", trackName: "Two", artists: "Band", onAccept: async (list, index) => { played = list[index].path; } });
	app.internet.watch();
	await app.pass(60);
	assert.equal(page.value, null);
	app.state.signal = "none";
	await app.pass(90);
	assert.equal(navigator.onLine, true);
	const button = (node, label) => !node?.type ? undefined : node.type === "DriveButton" && node.children.includes(label) ? node : node.children.map(child => button(child, label)).find(Boolean);
	assert.ok(button(page.value, "Play"));
	const draws = page.draws;
	await app.pass(120);
	assert.equal(page.draws, draws, "the checks do not draw anything again");
	button(page.value, "Play").props.onClick();
	assert.equal(played, "/2");
	app.state.signal = "up";
	await app.pass(40);
	assert.equal(page.value, null);
	page.unmount();
});

each("the map agrees: the downloaded one with no internet, and back with it, without asking twice", async () => {
	const app = await car();
	const { MapSourceSwitcher, offlineMapShown } = app.load("src/lib/mapSource.ts");
	let fonts, hills = "on", loading = false;
	// As Mapbox does, it takes no hills until the turn after a new basemap.
	const map = { on() {}, off() {}, getConfig: () => ({}), removeImport() {}, addImport() { loading = true; setTimeout(() => { loading = false; }, 0); }, setGlyphsUrl(url) { fonts = url; }, setTerrain(terrain) { if (terrain && loading) throw new Error("Style is not done loading"); hills = terrain ? "on" : "off"; } };
	const switcher = new MapSourceSwitcher(map, false, {}, () => ({ glyphs: "bravamap://fonts" }), () => true);
	app.internet.watch();
	await app.pass(31);
	app.state.signal = "refused";
	await app.pass(90);
	assert.equal(app.internet.online(), false);
	assert.equal(offlineMapShown(), true);
	assert.equal(hills, "off");
	assert.equal(fonts, "bravamap://fonts", "the names are drawn with this map's fonts, not those of the map before it");
	const before = app.asked.length;
	await app.pass(600);
	assert.ok(app.asked.length - before <= 62, `${app.asked.length - before} tries in ten minutes`);
	process.env.MAPBOX_TOKEN = "t";
	app.state.signal = "up";
	await app.pass(30);
	assert.equal(app.internet.online(), true);
	assert.equal(offlineMapShown(), false);
	await app.pass(1);
	assert.equal(hills, "on", "the hills come back with the signal");
	switcher.dispose();
});

each("music that is paused or off is not offered in every valley without signal", async () => {
	const app = await car();
	const Offer = app.load("src/components/OfflineOffer.tsx").default;
	const props = { local: { playlists: [{ name: "Trip", downloadId: "d", source: { kind: "playlist", id: "p", name: "Trip" }, tracks: [{ path: "/1", name: "Band - One" }] }] }, localMode: false, contextUri: "spotify:playlist:p", trackName: "One", artists: "Band", onAccept: async () => {}, playing: false };
	const page = mount(Offer, props);
	const lose = async () => { app.state.signal = "refused"; app.internet.suspect(); await app.pass(90); assert.equal(app.internet.online(), false); };
	const back = async () => { app.state.signal = "up"; await app.pass(60); assert.equal(app.internet.online(), true); };
	await app.pass(60);
	for (let valley = 0; valley < 2; valley++) { await lose(); assert.equal(page.value, null); await back(); }
	// Playing as the signal goes, and stopped by its going before that is known.
	props.playing = true; page.draw();
	await app.pass(30);
	props.playing = false; page.draw();
	await lose();
	assert.ok(page.value);
	page.unmount();
});
