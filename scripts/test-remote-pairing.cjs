// The car's side of the pairing, against the real relay in memory: node --test scripts/test-remote-pairing.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const compile = (file) => ts.transpileModule(fs.readFileSync(path.resolve(file), "utf8"), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
const load = (file, stubs = {}) => {
	const filename = path.resolve(file);
	const loaded = new Module(filename, module);
	loaded.filename = filename;
	loaded.paths = module.paths;
	const original = loaded.require.bind(loaded);
	loaded.require = (name) => stubs[name] ?? (name.startsWith(".") ? load(path.join(path.dirname(filename), `${name}.ts`), stubs) : original(name));
	loaded._compile(compile(file), filename);
	return loaded.exports;
};

const BOOK = { entries: [{ id: "a", type: "fuel", date: "2026-12-01", odo: 1000 }], reminders: { wof: "2027-03-01" }, odometer: { km: 1000, carDistanceM: 0 }, tags: { 5: "business" } };
/** A car with its own data folder. `net.relay` answers it; each request is noted in `net.log`. `old` is the relay as it was before codes were ended. */
async function car(t, { old = false } = {}) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brava-pairing-test-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	const { handle } = await import("../relay/worker.mjs");
	const { memoryDb } = await import("../relay/local.mjs");
	const env = { DB: memoryDb() };
	const real = async (url, init = {}) => {
		if (old && init.method === "DELETE" && url.endsWith("/car")) { env.DB = memoryDb(); return new Response("{}"); }
		return handle(new Request(old ? url.replace(/basedOn=\d+/, "") : url, init), env);
	};
	const net = { log: [], relay: real, real };
	t.mock.method(globalThis, "fetch", async (url, init) => { net.log.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`); return net.relay(url, init); });
	const handlers = {};
	load("src/remoteDestinationMain.ts", { electron: { app: { getPath: () => dir }, ipcMain: { handle: (key, run) => { handlers[key] = run; } } } }).registerRemoteDestinationIpc();
	const call = (name, ...args) => handlers[`remote:${name}`]({}, ...args);
	const phone = async (code, method, route, body) => { const reply = await real(`http://relay/${route}`, { method, headers: { authorization: `Bearer ${code}` }, body: body && JSON.stringify(body) }); return { status: reply.status, ...(await reply.json()) }; };
	const book = async (code) => (await phone(code, "GET", "logbook")).value;
	/** Waits for work the car does without being asked again. */
	const until = async (check) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise((done) => setTimeout(done, 10)); } assert.fail("it never happened"); };
	return { dir, net, call, phone, book, until, kept: () => fs.existsSync(path.join(dir, "kept-logbook.json")) };
}

for (const old of [false, true]) test(`unpairing keeps the logbook and gives it to the next code${old ? " (relay not updated)" : ""}`, async (t) => {
	const { call, phone, book, until, kept } = await car(t, { old });
	const { code } = await call("pair");
	await phone(code, "PUT", "logbook", BOOK);
	const after = await call("unpair");
	assert.deepEqual([after.code, after.error, after.logbookKept], [null, undefined, true]);
	const next = (await call("pair")).code;
	assert.notEqual(next, code);
	await until(async () => !kept());
	assert.deepEqual(await book(next), BOOK);
	assert.equal((await call("state")).logbookKept, false);
});
test("nothing is unpaired if the logbook cannot be fetched or saved", async (t) => {
	const { dir, net, call, phone, book } = await car(t);
	const { code } = await call("pair");
	await phone(code, "PUT", "logbook", BOOK);
	net.relay = async (url, init) => new URL(url).pathname === "/logbook" ? new Response("{}", { status: 500 }) : net.real(url, init);
	assert.match((await call("unpair")).error, /still paired/);
	net.relay = async () => { throw new Error("offline"); };
	assert.match((await call("unpair")).error, /needs internet/);
	net.relay = net.real;
	fs.mkdirSync(path.join(dir, "kept-logbook.json.tmp"));
	assert.match((await call("unpair")).error, /still paired/);
	assert.ok(!net.log.includes("DELETE /car"));
	assert.equal((await call("state")).code, code);
	assert.deepEqual(await book(code), BOOK);
});
test("a kept logbook waits for internet, and adds to what the next phone has entered", async (t) => {
	const { net, call, phone, book, until, kept } = await car(t);
	await phone((await call("pair")).code, "PUT", "logbook", BOOK);
	await call("unpair");
	net.relay = async () => { throw new Error("offline"); };
	const { code } = await call("pair");
	await until(() => net.log.at(-1) === "GET /logbook");
	assert.ok(kept());
	await phone(code, "PUT", "logbook", { entries: [{ id: "b" }], reminders: { wof: "2027-04-01", rego: "2027-05-01" }, odometer: null });
	net.relay = net.real;
	t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60000 });
	assert.equal(await call("send-stats", "{}"), true);
	await until(() => !kept());
	assert.deepEqual(await book(code), { entries: [{ id: "b" }, BOOK.entries[0]], reminders: { wof: "2027-04-01", rego: "2027-05-01" }, odometer: BOOK.odometer, tags: BOOK.tags });
});
test("a phone saving while the logbook goes back loses nothing", async (t) => {
	const { net, call, phone, book, until, kept } = await car(t);
	await phone((await call("pair")).code, "PUT", "logbook", BOOK);
	await call("unpair");
	net.relay = async (url, init) => {
		const reply = await net.real(url, init);
		// Straight after the car has read the empty logbook.
		if (new URL(url).pathname === "/logbook" && init.method === "GET") { net.relay = net.real; await phone(init.headers.authorization.slice(7), "PUT", "logbook", { entries: [{ id: "b" }], reminders: {} }); }
		return reply;
	};
	const { code } = await call("pair");
	await until(() => net.log.at(-1) === "PUT /logbook");
	assert.ok(kept());
	assert.deepEqual((await book(code)).entries, [{ id: "b" }]);
	t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60000 });
	await call("send-stats", "{}");
	await until(() => !kept());
	assert.deepEqual((await book(code)).entries.map((entry) => entry.id), ["b", "a"]);
});
test("stats arriving while unpairing cannot hand the kept logbook to the code being ended", async (t) => {
	const { net, call, phone, book, until, kept } = await car(t, { old: true });
	const { code } = await call("pair");
	await phone(code, "PUT", "logbook", BOOK);
	net.relay = async (url, init) => { if (init.method === "DELETE") { net.relay = net.real; await call("send-stats", "{}"); } return net.real(url, init); };
	await call("unpair");
	await call("send-stats", "{}");
	assert.ok(kept());
	const next = (await call("pair")).code;
	await until(() => !kept());
	assert.deepEqual(await book(next), BOOK);
});
test("a code the relay has already ended is forgotten, and two taps make one code", async (t) => {
	const { net, call } = await car(t);
	const [first, second] = await Promise.all([call("pair"), call("pair")]);
	assert.equal(first.code, second.code);
	// The reply to unpairing is lost.
	net.relay = async (url, init) => { const reply = await net.real(url, init); if (init.method === "DELETE") throw new Error("lost"); return reply; };
	assert.match((await call("unpair")).error, /internet/);
	assert.equal(await call("fetch"), null);
	assert.equal((await call("state")).code, null);
});

test("Unpair on the screen asks first, saying what goes and what is kept", async (t) => {
	const React = require("react");
	const slots = [], effects = [], calls = [];
	let at = 0;
	const useState = (first) => { const i = at++; if (!(i in slots)) slots[i] = typeof first === "function" ? first() : first; return [slots[i], (next) => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; };
	const paired = { available: true, code: "ABCD1234EFGH5678", url: "http://relay", logbookKept: false };
	globalThis.localStorage = { getItem: () => null, setItem() {} };
	globalThis.window = { electronRemote: { getState: async () => paired, unpair: async () => { calls.push("unpair"); return { ...paired, code: null, logbookKept: true }; }, pair: async () => paired } };
	t.after(() => { delete globalThis.localStorage; delete globalThis.window; });
	const DriveButton = () => null;
	const RemotePairing = load("src/components/RemotePairing.tsx", {
		react: { __esModule: true, default: React, useState, useEffect: (run) => effects.push(run), useMemo: (make) => make() },
		"@mui/material": { Box: "div", Typography: "p" }, "./DriveButton": { __esModule: true, default: DriveButton }, "../hooks/useRemoteDestination": { remoteBridge: () => globalThis.window.electronRemote },
		electron: { ipcRenderer: {} }, "../lib/phoneSync": {}, "qrcode-generator": { __esModule: true, default: require("qrcode-generator") },
	}).default;
	const screen = () => {
		at = 0;
		const buttons = {}, text = [];
		const walk = (node) => {
			if (Array.isArray(node)) { node.forEach(walk); return; }
			if (typeof node === "string") text.push(node);
			if (!node || typeof node !== "object") return;
			if (node.type === DriveButton) buttons[node.props.children] = node.props.onClick;
			walk(node.props.children);
		};
		walk(RemotePairing());
		return { buttons, text: text.join(" ") };
	};
	screen();
	effects.forEach((run) => run());
	await new Promise(setImmediate);
	screen().buttons["Unpair…"]();
	assert.deepEqual(calls, []);
	assert.match(screen().text, /live link stops.*deleted.*logbook \(fuel, servicing, odometer, reminders and business trips\) is saved on the car/);
	screen().buttons["Keep paired"]();
	assert.equal(screen().buttons.Unpair, undefined);
	screen().buttons["Unpair…"]();
	screen().buttons.Unpair();
	await new Promise(setImmediate);
	assert.deepEqual(calls, ["unpair"]);
	assert.match(screen().text, /logbook from the last phone is kept/);
	assert.ok(screen().buttons["Create pairing code"]);
});

test("a destination whose removal failed is removed later, and not offered again after a restart", async () => {
	const stored = new Map(), waiting = { id: "one", name: "Museum", lat: -43.5, lng: 172.6 };
	let online = false, onRelay = waiting, offered = 0;
	const removed = [];
	const start = () => {
		let tick;
		const effects = [];
		globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
		globalThis.window = { setInterval: (run) => { tick = run; return 1; }, clearInterval() {}, electronRemote: {
			fetch: async () => onRelay,
			done: async (id) => { removed.push(id); if (online) onRelay = null; },
			kept: async () => [], drop: async () => {},
		} };
		const { useRemoteDestination } = load("src/hooks/useRemoteDestination.ts", { react: { useRef: (current) => ({ current }), useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}], useCallback: (run) => run, useEffect: (run) => effects.push(run) }, "../lib/locationSearch": { validCoordinates: () => true } });
		const { settle } = useRemoteDestination({ ready: true, onTrip: false, offer: async ({ id }) => { offered++; settle(id); } });
		effects.forEach((run) => run());
		return async () => { await new Promise(setImmediate); tick(); await new Promise(setImmediate); };
	};
	await start()();
	assert.deepEqual([offered, removed.length], [1, 2]);
	online = true;
	await start()();
	assert.equal(offered, 1);
	assert.equal(onRelay, null);
	onRelay = { ...waiting, id: "two" };
	await start()();
	assert.equal(offered, 2);
	delete globalThis.localStorage;
	delete globalThis.window;
});
