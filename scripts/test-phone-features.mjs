// The phone app's Back button, offline copy, trip log, fuel costs and offline queue, and the relay's new exchanges and
// notifications: node --test scripts/test-phone-features.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { handle } from "../relay/worker.mjs";
import { memoryDb } from "../relay/local.mjs";
import { dueReminders, QUIET_MS, sweep } from "../relay/notices.mjs";
import { b64 } from "../relay/push.mjs";

const load = (file, require) => {
	const module = { exports: {} };
	const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
	new Function("module", "exports", "require", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(module, module.exports, require);
	return module.exports;
};
const { backStack } = load("webapp/back.ts");
const { keeping, forgetKept, KEPT_HEADER } = load("webapp/cache.ts");
const { tripCsv, rangeOf } = load("webapp/export.ts");
const { fuelPerKm, monthSpend } = load("src/lib/logbook.ts");

test("Back closes one thing at a time, and closing in the app leaves no stray history", () => {
	let listener, entries = 0, open = 0;
	const win = {
		history: { pushState: () => entries++, go: (by) => { entries += by; queueMicrotask(listener); } },
		addEventListener: (_type, run) => { listener = run; },
	};
	const sync = backStack(win, () => open, () => open--);
	open = 2; sync();
	assert.equal(entries, 2);
	entries--; listener(); // The phone's Back button.
	assert.deepEqual([open, entries], [1, 1]);
	open = 0; sync(); // Closed with its own button.
	assert.equal(entries, 0);
});

test("the last stats are shown with no signal, marked as old, and forgotten on unpairing", async () => {
	const stored = new Map();
	const storage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) };
	let online = true;
	const api = keeping(async () => { if (!online) throw new Error("offline"); return new Response('{"stats":1}'); }, storage);
	assert.equal((await api("/stats")).headers.has(KEPT_HEADER), false);
	online = false;
	const kept = await api("/stats");
	assert.equal(kept.headers.has(KEPT_HEADER), true);
	assert.deepEqual(await kept.json(), { stats: 1 });
	await assert.rejects(api("/destination"));
	forgetKept(storage);
	await assert.rejects(api("/stats"));
});

test("the trip log is safe to open in a spreadsheet, and the tax year starts in April", () => {
	const start = new Date(2026, 11, 3, 8, 5).getTime();
	const csv = tripCsv([{ start, end: start + 600000, distanceM: 12345, movingS: 540, fromName: "=HYPERLINK(1)", toName: 'Smith, "Joe"' }], { [start]: "business" });
	assert.equal(csv.split("\r\n")[1], `2026-12-03,08:05,08:15,'=HYPERLINK(1),"Smith, ""Joe""",12.3,9,Business`);
	assert.equal(rangeOf("tax-year", new Date(2026, 1, 1))[0], new Date(2025, 3, 1).getTime());
	assert.deepEqual(rangeOf("last-month", new Date(2026, 0, 15)), [new Date(2025, 11, 1).getTime(), new Date(2026, 0, 1).getTime()]);
});

test("fuel cost per km needs two priced fills, and leaves out the first one's cost", () => {
	const fill = (odo, cost) => ({ type: "fuel", date: "2026-12-01", odo, cost });
	assert.equal(fuelPerKm([fill(100, 90)]), null);
	assert.equal(fuelPerKm([fill(100, 90), fill(600, 100)]), 0.2);
	assert.equal(fuelPerKm([fill(0, 50), fill(100), fill(200, 10), fill(300, 30)]), 0.2);
	assert.deepEqual(monthSpend([fill(1, 40), { type: "service", date: "2026-12-09", odo: 2, cost: 200 }], "2026-12"), { fuel: 40, service: 200 });
});

test("a reminder is sent once at each stage", () => {
	const book = { reminders: { wof: "2026-12-20", serviceKm: 10500 }, odometer: { km: 10000, carDistanceM: 0 } };
	const first = dueReminders(book, 0, "2026-12-14");
	assert.deepEqual(first.messages.map((m) => m.title), ["WOF is due in 6 days", "Service is due in 500 km"]);
	assert.equal(dueReminders(book, 0, "2026-12-15", first.told).messages.length, 0);
	assert.deepEqual(dueReminders(book, 600000, "2026-12-21", first.told).messages.map((m) => m.title), ["WOF is overdue", "Service is overdue"]);
});

const CODE = "ABCD1234EFGH5678";
const call = async (env, method, path, body, now = 1000) => {
	const response = await handle(new Request(`http://relay/${path}`, { method, headers: { authorization: `Bearer ${CODE}` }, body: body && JSON.stringify(body) }), env, now, (work) => env.work.push(work));
	return { status: response.status, ...(await response.json()) };
};

/** A relay with one phone subscribed, counting the notifications it sends. */
async function subscribed() {
	const phone = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
	const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
	const env = {
		DB: memoryDb(), work: [], sent: 0,
		VAPID_PUBLIC: b64(await crypto.subtle.exportKey("raw", vapid.publicKey)),
		VAPID_PRIVATE: (await crypto.subtle.exportKey("jwk", vapid.privateKey)).d,
	};
	env.fetch = async () => { env.sent++; return new Response(null, { status: 201 }); };
	await call(env, "PUT", "push", { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: b64(await crypto.subtle.exportKey("raw", phone.publicKey)), auth: b64(new Uint8Array(16)) } });
	return env;
}
const settle = async (env) => { while (env.work.length) await env.work.shift(); };

test("a trip is announced when it finishes, or once the car goes quiet, and only once", async () => {
	const env = await subscribed();
	const now = Date.UTC(2026, 11, 14, 0, 0);
	const trip = { start: now - 600000, end: now, distanceM: 5000, movingS: 500, score: 90 };
	const stats = (open) => ({ profile: "A", tripStates: true, recentTrips: [{ ...trip, ...(open ? { open } : {}) }] });
	await call(env, "PUT", "stats", stats(true), now);
	await settle(env);
	await sweep(env, now + 60000);
	assert.equal(env.sent, 0, "still driving");
	await sweep(env, now + QUIET_MS);
	assert.equal(env.sent, 1);
	await call(env, "PUT", "stats", stats(false), now + QUIET_MS * 2);
	await settle(env);
	assert.equal(env.sent, 1, "already said");
});

test("a car that does not mark open trips is never announced", async () => {
	const env = await subscribed();
	await call(env, "PUT", "stats", { profile: "A", recentTrips: [{ start: 1, end: 500, distanceM: 1, movingS: 1 }] });
	await settle(env);
	await sweep(env, 1000 + QUIET_MS);
	assert.equal(env.sent, 0);
});

test("place changes, history and trip tags are kept and checked", async () => {
	const env = { DB: memoryDb(), work: [] };
	await call(env, "PUT", "place-edits", { items: [{ id: "a", op: "home", profile: "A", name: "House", lat: 1, lng: 2 }, { id: "b", op: "remove", profile: "A", target: "work" }, { id: "c", op: "home", name: "bad" }] });
	assert.equal((await call(env, "GET", "place-edits")).value.items.length, 2);
	await call(env, "DELETE", "place-edits?id=a");
	assert.deepEqual((await call(env, "GET", "place-edits")).value.items.map((item) => item.id), ["b"]);
	await call(env, "PUT", "history", { trips: [{ start: 1, end: 2, distanceM: 3, toName: "Home" }, { start: "x" }] });
	assert.equal((await call(env, "GET", "history")).value.trips.length, 1);
	await call(env, "PUT", "logbook", { entries: [], reminders: {}, tags: { 5: "business", nope: "business", 6: "other" } });
	assert.deepEqual((await call(env, "GET", "logbook")).value.tags, { 5: "business" });
});
