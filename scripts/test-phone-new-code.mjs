// Scanning the car's new pairing code on a phone that still holds the ended one: the real phone app against the real relay, without a screen.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { memoryDb } from "../relay/local.mjs";
import { handle } from "../relay/worker.mjs";

const OLD = "ABCD1234EFGH5678", NEW = "ZZZZ1234EFGH5678";
const wait = ms => new Promise(done => setTimeout(done, ms));
/** Stands in for everything on the page: any property of it, or call to it, is itself. */
const page = (() => {
	const all = new Proxy(function () {}, {
		get: (own, key) => key === Symbol.toPrimitive ? () => "" : key === Symbol.iterator ? function* () {} : key === "then" ? undefined : key === "value" || key === "textContent" ? "" : key in own && key !== "name" && key !== "length" ? own[key] : all,
		set: () => true, apply: () => all, construct: () => all,
	});
	return all;
})();
// Parts of the page this does not look at trip over the stand-in.
process.on("unhandledRejection", () => {});

/** What the phone has saved once the page has been replaced, `replacedMs` after it asks to be loaded again. */
async function scan({ answerMs, replacedMs, notifications }) {
	const env = { DB: memoryDb() };
	const ask = (code, path, init = {}) => handle(new Request(`http://relay${path}`, { ...init, headers: { authorization: `Bearer ${code}` } }), env);
	await ask(OLD, "/car", { method: "DELETE" });
	await ask(NEW, "/stats", { method: "PUT", body: '{"streaks":{"days":0}}' });
	const store = new Map([["brava-pairing-code", OLD]]);
	let open = true, subscribed = notifications, reloads = 0;
	const subscription = { toJSON: () => ({ endpoint: "https://fcm.googleapis.com/x", keys: {} }), unsubscribe: async () => { await wait(20); subscribed = false; } };
	const globals = {
		document: { getElementById: () => page, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, visibilityState: "visible" },
		localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => { if (open) store.set(key, String(value)); }, removeItem: key => { if (open) store.delete(key); } },
		location: { hash: `#pair=${NEW}`, search: "", pathname: "/", origin: "http://relay", reload() { if (!reloads++) setTimeout(() => { open = false; }, replacedMs); } },
		history: { replaceState() {} }, confirm: () => true, matchMedia: () => ({ matches: false }),
		navigator: { userAgent: "", serviceWorker: { register: async () => {}, ready: Promise.resolve({ pushManager: { getSubscription: async () => subscribed ? subscription : null } }) } },
		fetch: async (path, init = {}) => { await wait(answerMs); return open ? handle(new Request(`http://relay${path}`, { method: init.method, body: init.body, headers: init.headers }), env) : new Promise(() => {}); },
		requestAnimationFrame() {}, MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
	};
	globals.window = { setTimeout: (run, ms) => { const timer = setTimeout(() => open && run(), ms); timer.unref(); return timer; }, clearTimeout, setInterval: () => 0, clearInterval() {}, addEventListener() {}, scrollY: 0, PushManager: 1, Notification: 1 };
	const loaded = {};
	const load = name => {
		if (loaded[name]) return loaded[name].exports;
		const module = loaded[name] = { exports: {} };
		const js = ts.transpileModule(readFileSync(new URL(`../webapp/${name}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
		new Function("module", "exports", "require", ...Object.keys(globals), js)(module, module.exports, path => {
			const part = path.split("/").pop();
			if (path.startsWith("./") && ["api", "cache", "pairing", "extras"].includes(part)) return load(part);
			return part === "shared" ? { hasLink: () => false, readShared: () => null } : page;
		}, ...Object.values(globals));
		return module.exports;
	};
	load("app");
	await wait(replacedMs + answerMs * 3 + 100);
	assert.ok(reloads, "the page is loaded again with the new code");
	return store;
}

for (const how of [{ answerMs: 30, replacedMs: 100, notifications: false }, { answerMs: 30, replacedMs: 100, notifications: true }, { answerMs: 80, replacedMs: 60, notifications: false }]) {
	test(`the new code is kept when answers to the old one come in late (${JSON.stringify(how)})`, async () => {
		const store = await scan(how);
		assert.equal(store.get("brava-pairing-code"), NEW);
		assert.equal(store.has("brava-pairing-ended"), false);
	});
}
