// The phone app on a poor connection or with two phones: opening without a signal, saving the logbook, the end of a pairing,
// what an export leaves out, live links, pasted map links and the map behind a trip: node --test scripts/test-phone-offline.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { handle } from "../relay/worker.mjs";
import { memoryDb } from "../relay/local.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
/** Loads one module, giving it its imports by file name and whatever parts of a browser it uses. */
const load = (file, imports = {}, globals = {}) => {
	const module = { exports: {} };
	const code = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
	new Function("module", "exports", "require", ...Object.keys(globals), code)(module, module.exports, (name) => imports[name.split("/").pop()] ?? assert.fail(name), ...Object.values(globals));
	return module.exports;
};
const cacheModule = load("webapp/cache.ts");
const { keeping, KEPT_HEADER } = cacheModule;
const { endedPairing } = load("webapp/api.ts");
const { editLogbook } = load("webapp/logbookSave.ts", { cache: cacheModule, logbook: load("src/lib/logbook.ts") });
const { exportNote, logTrips } = load("webapp/export.ts");
const { hasLink, readShared } = load("webapp/shared.ts");
const { mapPicture, routeView } = load("webapp/routeMap.ts");

// --- The service worker ---

const ORIGIN = "https://brava.test";
/** The worker with a pretend phone cache and network. `net` maps a path to a body, or to a function returning a response. */
function worker({ net, stored = {}, full = false }) {
	const kept = new Map(Object.entries(stored).map(([path, body]) => [ORIGIN + path, new Response(body)]));
	const asked = [], listeners = {};
	const address = (request) => new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
	const cache = {
		match: async (request) => kept.get(address(request))?.clone(),
		put: async (request, response) => { if (full) throw new Error("QuotaExceededError"); kept.set(address(request), new Response(await response.arrayBuffer(), response)); },
		delete: async (request) => kept.delete(address(request)),
		keys: async () => [...kept.keys()].map((url) => ({ url })),
	};
	const fetch = async (request) => {
		const path = address(request).slice(ORIGIN.length);
		asked.push(path);
		const found = net[path];
		if (found === undefined) throw new TypeError("Failed to fetch");
		return typeof found === "function" ? found() : new Response(found);
	};
	const self = { location: { origin: ORIGIN }, addEventListener: (type, run) => { listeners[type] = run; }, skipWaiting() {}, clients: { claim() {} } };
	// Three seconds of patience pass in 30 ms.
	const quick = (run, ms, ...rest) => setTimeout(run, ms / 100, ...rest);
	new Function("self", "caches", "fetch", "setTimeout", read("webapp/static/sw.js"))(self, { open: async () => cache }, fetch, quick);
	const later = [];
	const fire = (type, extra) => { let answer; listeners[type]({ waitUntil: (work) => later.push(work), respondWith: (work) => { answer = work; }, ...extra }); return answer; };
	return {
		asked, net,
		settle: () => Promise.all(later.splice(0)),
		paths: () => [...kept.keys()].map((url) => url.slice(ORIGIN.length)).sort(),
		install: () => fire("install"),
		get: async (path, mode = "cors") => { const answer = fire("fetch", { request: { url: ORIGIN + path, method: "GET", mode } }); return answer ? (await answer).text() : undefined; },
	};
}
const page = (hash) => `<script src="/app.${hash}.js"></script>`;
const slow = (body, ms) => () => new Promise((resolve) => setTimeout(() => resolve(new Response(body)), ms));

test("the first visit keeps all it takes to open again with no signal", async () => {
	const phone = worker({ net: { "/": page("aaaa1111"), "/app.aaaa1111.js": "one" } });
	phone.install();
	await phone.settle();
	phone.net["/"] = phone.net["/app.aaaa1111.js"] = undefined;
	assert.equal(await phone.get("/", "navigate"), page("aaaa1111"));
	assert.equal(await phone.get("/app.aaaa1111.js"), "one");
});

test("a new version opens at once on a good connection, from a phone last used with the old worker", async () => {
	// The old worker left every version's script behind.
	const phone = worker({ net: { "/": page("cccc3333"), "/app.cccc3333.js": "three" }, stored: { "/": page("bbbb2222"), "/app.aaaa1111.js": "one", "/app.bbbb2222.js": "two", "/icon-192.png": "icon" } });
	assert.equal(await phone.get("/", "navigate"), page("cccc3333"));
	assert.equal(await phone.get("/app.cccc3333.js"), "three");
	await phone.settle();
	// The version before stays for a page that may still be opening from it, and goes the time after.
	assert.deepEqual(phone.paths(), ["/", "/app.bbbb2222.js", "/app.cccc3333.js", "/icon-192.png"]);
	await phone.get("/", "navigate");
	await phone.settle();
	assert.deepEqual(phone.paths(), ["/", "/app.cccc3333.js", "/icon-192.png"]);
	assert.equal(phone.asked.filter((path) => path.startsWith("/app.")).length, 1, "a script is downloaded once");
});

test("on a weak signal the kept version opens, and the new one is ready for next time", async () => {
	const phone = worker({ net: { "/": page("bbbb2222"), "/app.bbbb2222.js": slow("two", 120) }, stored: { "/": page("aaaa1111"), "/app.aaaa1111.js": "one" } });
	assert.equal(await phone.get("/", "navigate"), page("aaaa1111"), "not a page whose script is still minutes away");
	assert.equal(await phone.get("/app.aaaa1111.js"), "one");
	await phone.settle();
	assert.equal(await phone.get("/", "navigate"), page("bbbb2222"));
});

test("a kept page without its script is not opened in place of one on its way", async () => {
	const phone = worker({ net: { "/": slow(page("bbbb2222"), 80), "/app.bbbb2222.js": "two" }, stored: { "/": page("aaaa1111") } });
	assert.equal(await phone.get("/", "navigate"), page("bbbb2222"));
	await phone.settle();
});

test("a server error or a half-published version leaves the kept one alone", async () => {
	for (const net of [{ "/": () => new Response("down", { status: 503 }) }, { "/": page("bbbb2222"), "/app.bbbb2222.js": () => new Response("", { status: 404 }) }]) {
		const phone = worker({ net, stored: { "/": page("aaaa1111"), "/app.aaaa1111.js": "one" } });
		assert.equal(await phone.get("/", "navigate"), page("aaaa1111"));
		await phone.settle();
		assert.deepEqual(phone.paths(), ["/", "/app.aaaa1111.js"]);
	}
});

test("a phone with no room left still gets the new version", async () => {
	const phone = worker({ full: true, net: { "/": page("bbbb2222"), "/app.bbbb2222.js": "two", "/icon-192.png": "icon" }, stored: { "/": page("aaaa1111"), "/app.aaaa1111.js": "one" } });
	assert.equal(await phone.get("/", "navigate"), page("bbbb2222"));
	assert.equal(await phone.get("/app.bbbb2222.js"), "two");
	assert.equal(await phone.get("/icon-192.png"), "icon");
	await phone.settle();
	assert.ok(phone.paths().includes("/app.aaaa1111.js"));
});

test("a place shared with no signal opens the app, and is neither sent nor kept", async () => {
	const phone = worker({ net: {}, stored: { "/": page("aaaa1111"), "/app.aaaa1111.js": "one" } });
	assert.equal(await phone.get("/?title=Cafe&text=geo:-43.5,172.6", "navigate"), page("aaaa1111"));
	await phone.settle();
	assert.deepEqual(phone.asked, ["/"]);
	assert.deepEqual(phone.paths(), ["/", "/app.aaaa1111.js"]);
	assert.equal(await phone.get("/logbook?basedOn=1"), undefined, "data is left to the network");
	assert.equal(await phone.get("/location"), undefined);
});

// --- The logbook ---

const storage = () => { const kept = new Map(); return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }; };
const fill = (id) => ({ id, type: "fuel", date: "2026-12-27", odo: 1000 });
const adding = (id) => (book) => ({ ...book, entries: [fill(id), ...book.entries] });
/** Phones on one relay. `clock` moves on with each request, as the relay tells saves apart by their time. */
function phones(env = { DB: memoryDb() }) {
	let clock = 1000;
	const signal = { on: true };
	const phone = () => keeping(async (path, init = {}) => {
		if (!signal.on) throw new TypeError("Failed to fetch");
		return handle(new Request(`http://relay${path}`, { ...init, headers: { authorization: "Bearer ABCD1234EFGH5678" } }), env, ++clock);
	}, storage());
	return { phone, signal };
}
const entries = async (api) => (await (await api("/logbook")).json()).value.entries.map((entry) => entry.id);

test("an entry typed with no signal is saved once there is some", async () => {
	const { phone, signal } = phones();
	const api = phone();
	await editLogbook(api, adding("a"));
	signal.on = false;
	assert.equal(await editLogbook(api, adding("b")), "offline");
	signal.on = true;
	assert.deepEqual((await editLogbook(api, adding("b"))).entries.map((entry) => entry.id), ["b", "a"]);
	assert.deepEqual(await entries(api), ["b", "a"]);
});

test("a save from one phone keeps what another has just added", async () => {
	const { phone } = phones();
	const mine = phone(), theirs = phone();
	await editLogbook(mine, adding("a"));
	await editLogbook(theirs, adding("b"));
	await editLogbook(mine, adding("c"));
	assert.deepEqual(await entries(mine), ["c", "b", "a"]);
	// Saved in the moment between this phone reading the logbook and writing it back.
	let once = true;
	const late = async (path, init) => { if (init?.method === "PUT" && once) { once = false; await editLogbook(theirs, adding("d")); } return mine(path, init); };
	await editLogbook(late, adding("e"));
	assert.deepEqual(await entries(mine), ["e", "d", "c", "b", "a"]);
});

test("a relay that knows nothing of basedOn still saves, and one that always refuses is given up on", async () => {
	const paths = [];
	const old = async (path, init) => { paths.push(path); return init ? new Response("{}") : new Response('{"value":null,"updated":null}'); };
	assert.deepEqual((await editLogbook(old, adding("a"))).entries.map((entry) => entry.id), ["a"]);
	assert.deepEqual(paths, ["/logbook", "/logbook?basedOn=0"]);
	assert.equal(await editLogbook(async (_path, init) => init ? new Response('{"error":"stale"}', { status: 409 }) : new Response('{"value":null,"updated":5}'), adding("a")), "failed");
});

test("a save is what the phone shows with no signal afterwards", async () => {
	const { phone, signal } = phones();
	const api = phone();
	await editLogbook(api, adding("a"));
	signal.on = false;
	const kept = await api("/logbook");
	assert.ok(kept.headers.has(KEPT_HEADER));
	assert.deepEqual((await kept.json()).value.entries.map((entry) => entry.id), ["a"]);
});

/** The logbook card itself, in as little of a page as it needs. */
function logbookCard(api) {
	const element = (tag, text = "") => ({
		tag, textContent: text, value: "", children: [], open: false, on: {}, setAttribute() {},
		append(...nodes) { this.children.push(...nodes); }, replaceChildren(...nodes) { this.children = nodes; },
		addEventListener(type, run) { this.on[type] = run; }, hasChildNodes() { return this.children.length > 0; },
		all() { return [this, ...this.children.flatMap((child) => child.all?.() ?? [])]; },
		querySelector() { return this.all().find((node) => node.tag === "details" && node.open) ?? null; },
	});
	const { logbook } = load("webapp/logbook.ts", { stats: { element }, logbook: load("src/lib/logbook.ts"), logbookSave: load("webapp/logbookSave.ts", { cache: cacheModule, logbook: load("src/lib/logbook.ts") }) }, { confirm: () => true });
	const { card, load: refresh } = logbook(api, () => 0);
	const form = (title) => card.all().find((node) => node.tag === "details" && node.children[0].textContent === title);
	return {
		refresh,
		open: (title) => { form(title).open = true; },
		type: (title, label, value) => { form(title).all().find((node) => node.tag === "label" && node.textContent === label).children[0].value = value; },
		save: async (title) => { form(title).children[1].on.submit({ preventDefault() {} }); await new Promise((resolve) => setTimeout(resolve, 50)); },
		says: () => card.children.at(-1).textContent,
	};
}

test("a form filled in with no signal can be saved from where it is once there is some", async () => {
	const { phone, signal } = phones();
	const api = phone(), other = phone();
	await editLogbook(api, (book) => ({ ...adding("a")(book), reminders: { wof: "2027-01-01", rego: "2027-02-02" } }));
	signal.on = false;
	const card = logbookCard(api);
	await card.refresh();
	card.open("Add a fill-up");
	card.type("Add a fill-up", "Odometer (km)", "1500");
	await card.save("Add a fill-up");
	assert.match(card.says(), /You're offline/);
	signal.on = true;
	await editLogbook(other, adding("b"));
	await card.refresh();
	await card.save("Add a fill-up");
	const saved = (await (await other("/logbook")).json()).value;
	assert.equal(saved.entries[0].odo, 1500);
	assert.deepEqual(saved.entries.slice(1).map((entry) => entry.id), ["b", "a"]);
	assert.equal(card.says(), "");
	// Each reminder is saved only if it was changed here.
	await editLogbook(other, (book) => ({ ...book, reminders: { ...book.reminders, rego: "2028-02-02" } }));
	card.type("Set reminders", "WOF due", "2028-01-01");
	await card.save("Set reminders");
	assert.deepEqual((await (await other("/logbook")).json()).value.reminders, { wof: "2028-01-01", rego: "2028-02-02" });
});

// --- The end of a pairing ---

test("only a pairing the car has ended sends the phone back to the first screen", async () => {
	const answer = (status, body) => new Response(body, { status });
	assert.equal(await endedPairing(answer(410, '{"error":"unpaired"}')), true);
	assert.equal(await endedPairing(answer(410, '{"error":"This link has ended."}')), false);
	assert.equal(await endedPairing(answer(410, "<html>")), false);
	assert.equal(await endedPairing(answer(401, '{"error":"unpaired"}')), false);
	const { phone } = phones();
	const api = phone();
	await editLogbook(api, adding("a"));
	assert.equal((await api("/car", { method: "DELETE" })).status, 200);
	const after = await api("/logbook");
	assert.equal(await endedPairing(after), true);
	assert.equal((await after.json()).error, "unpaired", "the reply can still be read");
});

// --- The trip log ---

test("an export says when it does not reach back as far as was asked", () => {
	const at = (month, day) => new Date(2026, month, day).getTime();
	const trip = (start) => ({ start, end: start + 1, distanceM: 1, movingS: 1 });
	const trips = [trip(at(11, 20)), trip(at(9, 3))];
	assert.equal(exportNote(1, at(11, 1), trips, null), "1 trip.");
	assert.equal(exportNote(2, at(3, 1), trips, null), "2 trips. The trip log only goes back to 3 October 2026.");
	assert.equal(exportNote(2, at(3, 1), trips, at(9, 3)), "2 trips. The trip log only goes back to 3 October 2026.");
	assert.match(exportNote(2, at(3, 1), trips, at(4, 6)), /The car has trips from 6 May 2026 that this phone does not\.$/);
	assert.equal(exportNote(0, at(11, 1), trips, null), "No trips in that time.");
	// The latest trips may be newer than the history, and are not counted twice.
	assert.deepEqual(logTrips([trip(2), trip(1)], [trip(3), trip(2)]).map((each) => each.start), [3, 2, 1]);
});

// --- Sharing the drive ---

/** The home screen's live link buttons on a phone, against the relay. */
function sharer(api, { stored = storage(), share, clipboard = async () => {}, confirm = () => true } = {}) {
	const nodes = {}, said = [], sharedLinks = [], copied = [];
	const $ = (id) => nodes[id] ??= { hidden: true, disabled: false, textContent: "", addEventListener(_type, run) { this.tap = run; } };
	const { liveShare } = load("webapp/journey.ts", { stats: {} }, {
		document: { getElementById: $ }, localStorage: stored, location: { origin: ORIGIN }, confirm,
		navigator: { share: async ({ url }) => { await share?.(); sharedLinks.push(url); }, clipboard: { writeText: async (url) => { await clipboard(); copied.push(url); } } },
	});
	liveShare(api, (message) => said.push(message));
	return { $, said, sharedLinks, copied, stored };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const live = (api, url) => handle(new Request("http://relay/shared", { headers: { authorization: `Bearer ${url.split("=")[1]}` } }), api.env).then((response) => response.status);
/** `now` is the real time, as the phone compares the link's end with its own clock. */
function linkRelay() {
	const env = { DB: memoryDb() };
	const api = (path, init = {}) => handle(new Request(`http://relay${path}`, { ...init, headers: { authorization: "Bearer ABCD1234EFGH5678" } }), env);
	return Object.assign(api, { env });
}

test("sharing the drive again sends the same link, which goes on working", async () => {
	const api = linkRelay();
	const phone = sharer(api);
	await phone.$("share-drive").tap();
	await phone.$("share-drive").tap();
	assert.equal(phone.sharedLinks.length, 2);
	assert.equal(phone.sharedLinks[0], phone.sharedLinks[1]);
	assert.equal(await live(api, phone.sharedLinks[0]), 200);
	// Also after closing and opening the app.
	const again = sharer(api, { stored: phone.stored });
	await again.$("share-drive").tap();
	assert.equal(again.sharedLinks[0], phone.sharedLinks[0]);
	await again.$("share-stop").tap();
	await again.$("share-drive").tap();
	assert.notEqual(again.sharedLinks[1], phone.sharedLinks[0], "a stopped link is not sent again");
	assert.equal(await live(api, again.sharedLinks[1]), 200);
});

test("ending someone else's live link is asked about first", async () => {
	const api = linkRelay();
	const first = sharer(api);
	await first.$("share-drive").tap();
	let asked = 0;
	const other = sharer(api, { confirm: () => { asked++; return false; } });
	await other.$("share-drive").tap();
	assert.deepEqual([asked, other.sharedLinks.length, other.$("share-drive").disabled], [1, 0, false]);
	assert.equal(await live(api, first.sharedLinks[0]), 200);
});

test("a link that could not be shared can be copied, and closing the share sheet says nothing", async () => {
	const refuse = (name) => () => { throw Object.assign(new Error(name), { name }); };
	const phone = sharer(linkRelay(), { share: refuse("NotAllowedError") });
	await phone.$("share-drive").tap();
	assert.equal(phone.$("share-copy").hidden, false);
	phone.$("share-copy").tap();
	await tick();
	assert.match(phone.copied[0], /^https:\/\/brava\.test\/#watch=[a-f0-9]{32}$/);
	assert.equal(phone.$("share-copy").hidden, true);
	const closed = sharer(linkRelay(), { share: refuse("AbortError") });
	await closed.$("share-drive").tap();
	assert.deepEqual([closed.$("share-copy").hidden, closed.said], [true, []]);
});

// --- Pasted links ---

test("a pasted map link is told apart from a search", () => {
	for (const link of ["https://maps.app.goo.gl/abc123", "Te Papa\nhttps://maps.app.goo.gl/abc123", "geo:-43.5,172.6"]) assert.equal(hasLink(link), true, link);
	for (const words of ["12 High Street", "geology museum", "maps.app", ""]) assert.equal(hasLink(words), false, words);
	assert.deepEqual(readShared("", "https://maps.app.goo.gl/abc123?g_st=ic", ""), { kind: "short", url: "https://maps.app.goo.gl/abc123?g_st=ic", name: "" });
	assert.deepEqual(readShared("", "https://maps.apple.com/place?coordinate=-43.5312,172.6362&name=Museum", "").coords, [172.6362, -43.5312]);
	assert.equal(readShared("", "https://example.com/", ""), null);
});

// --- The map behind a trip ---

test("a trip's line sits where the map picture behind it has the same roads", () => {
	const [width, height] = [320, 180];
	for (const points of [[[172.63, -43.53], [172.71, -43.61], [172.58, -43.55]], [[172.6, -43.5], [174.78, -41.29]], [[172.63, -43.53], [172.63, -43.53]]]) {
		const view = routeView(points, width, height, 24);
		for (const point of points) {
			const [x, y] = view.at(point);
			assert.ok(x >= 23.9 && x <= width - 23.9 && y >= 23.9 && y <= height - 23.9, `${x}, ${y}`);
			// Where Mapbox draws the same point on a picture with this centre and zoom.
			const world = 512 * 2 ** view.zoom, north = (lat) => Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
			assert.ok(Math.abs(width / 2 + ((point[0] - view.center[0]) / 360) * world - x) < 0.1);
			assert.ok(Math.abs(height / 2 - (north(point[1]) - north(view.center[1])) * world - y) < 0.1);
		}
		assert.ok(view.zoom <= 16);
		assert.match(mapPicture(view, width, height, "pk.x"), /^https:\/\/api\.mapbox\.com\/styles\/v1\/mapbox\/dark-v11\/static\/17\d\.\d{6},-4\d\.\d{6},\d+\.\d\d,0\/320x180@2x\?access_token=pk\.x$/);
	}
});
