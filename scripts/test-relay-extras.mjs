// The phone and car exchanges beyond the destination: node --test scripts/test-relay-extras.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { handle } from "../relay/worker.mjs";
import { memoryDb } from "../relay/local.mjs";
import { WATCH_MS } from "../relay/extras.mjs";
import { b64, encrypt, readSubscription, unb64 } from "../relay/push.mjs";

const CODE = "ABCD1234EFGH5678";
const call = async (env, method, path, body, { token = CODE, now = 1000 } = {}) => {
	const response = await handle(new Request(`http://relay/${path}`, { method, headers: { authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }), env, now, (work) => env.work.push(work));
	return { status: response.status, ...(await response.json()) };
};
const make = (extra) => ({ DB: memoryDb(), work: [], ...extra });
const museum = { name: "Museum", lat: -43.53, lng: 172.63 };

test("a destination keeps its stops", async () => {
	const env = make();
	await call(env, "PUT", "destination", { ...museum, stops: [museum] });
	assert.equal((await call(env, "GET", "destination")).destination.stops.length, 1);
	assert.equal((await call(env, "PUT", "destination", { ...museum, stops: [{ name: "x", lat: 200, lng: 0 }] })).status, 400);
});
test("documents are validated, and music requests are removed one at a time", async () => {
	const env = make();
	assert.equal((await call(env, "PUT", "places", { places: [{ ...museum, label: "Home" }, { name: "bad" }] })).status, 200);
	assert.equal((await call(env, "GET", "places")).value.places.length, 1);
	await call(env, "PUT", "music-requests", { items: [{ kind: "album", id: "a1", name: "A" }, { kind: "liked", id: "", name: "Liked" }] });
	await call(env, "DELETE", "music-requests?id=album:a1");
	assert.deepEqual((await call(env, "GET", "music-requests")).value.items.map((item) => item.kind), ["liked"]);
	assert.equal((await call(env, "PUT", "logbook", { entries: "no" })).status, 400);
	assert.equal((await call(env, "GET", "nothing")).status, 404);
});
test("a logbook made from an out of date copy is refused, and one that does not say is taken", async () => {
	const env = make();
	const book = (id) => ({ entries: [{ id }], reminders: {} });
	const ids = async () => (await call(env, "GET", "logbook")).value.entries[0].id;
	assert.equal((await call(env, "GET", "logbook")).updated, null);
	assert.equal((await call(env, "PUT", "logbook?basedOn=0", book("a"))).status, 200);
	const { updated } = await call(env, "GET", "logbook");
	assert.equal(updated, 1000);
	for (const basedOn of ["0", "", "999", "x"]) {
		const reply = await call(env, "PUT", `logbook?basedOn=${basedOn}`, book("b"));
		assert.deepEqual([reply.status, reply.error], [409, "stale"], basedOn);
	}
	assert.equal(await ids(), "a");
	// Two phones save from the same copy in the same millisecond: only one can win.
	const both = await Promise.all(["c", "d"].map((id) => call(env, "PUT", `logbook?basedOn=${updated}`, book(id))));
	assert.deepEqual(both.map((reply) => reply.status).sort(), [200, 409]);
	assert.equal((await call(env, "GET", "logbook")).updated, both.find((reply) => reply.status === 200).updated);
	assert.equal((await call(env, "PUT", "logbook", book("e"))).status, 200);
	assert.equal(await ids(), "e");
});
test("the trip history takes all the car keeps, and says when the oldest was", async () => {
	const env = make();
	const module = { exports: {} };
	new Function("module", "exports", "require", ts.transpileModule(readFileSync(new URL("../src/lib/phoneSync.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module, module.exports, () => ({}));
	const { sharedHistory } = module.exports;
	const START = 1700000000000;
	const trips = Array.from({ length: 1000 }, (_, i) => ({ start: START + i * 3600000, end: START + i * 3600000 + 1800000, distanceM: 123456, movingS: 1700, score: 95, from: [0, 0], to: [0, 0] }));
	const sent = sharedHistory(trips, () => "A rather long name for a place in New Zealand");
	assert.equal((await call(env, "PUT", "history", sent)).status, 200);
	const { value } = await call(env, "GET", "history");
	assert.deepEqual([value.trips.length, value.oldest, value.trips[999].start], [1000, START, START]);
	assert.equal(value.trips[0].toName, "A rather long name for a place in New Ze");
	assert.equal(value.trips[999].toName, null, "names go before trips do");
	assert.equal(value.trips[999].distanceM, 123456);
	const short = sharedHistory(trips, () => "Home");
	assert.ok(short.trips.every((trip) => trip.toName === "Home"));
	assert.equal((await call(env, "PUT", "history", { trips: [] })).status, 200);
	assert.deepEqual((await call(env, "GET", "history")).value, { trips: [] });
	assert.equal((await call(env, "PUT", "history", sharedHistory([], () => null))).status, 200);
});
test("a watch link shows only position and arrival, ends on time, and can be stopped", async () => {
	const env = make();
	await call(env, "PUT", "location", { lat: 1, lng: 2, heading: 0 });
	const { token } = await call(env, "POST", "watch");
	await call(env, "PUT", "trip", { destination: "Museum", etaMs: 5000 });
	const seen = await call(env, "GET", "shared", undefined, { token });
	assert.equal(seen.trip.destination, "Museum");
	assert.equal(seen.location.lat, 1);
	assert.equal((await call(env, "GET", "stats", undefined, { token })).status, 401);
	assert.equal((await call(env, "GET", "shared", undefined, { token, now: 1000 + WATCH_MS })).status, 410);
	await call(env, "DELETE", "watch");
	assert.equal((await call(env, "GET", "shared", undefined, { token })).status, 410);
});
test("a notification is encrypted so the subscriber can read it, and sent when the car collects", async () => {
	const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
	const mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
	const auth = crypto.getRandomValues(new Uint8Array(16));
	const subscription = { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: b64(mine), auth: b64(auth) } };
	assert.equal(readSubscription({ ...subscription, endpoint: "https://evil.example/x" }), null);

	const sealed = await encrypt(subscription, "hello");
	const salt = sealed.slice(0, 16), theirs = sealed.slice(21, 21 + sealed[20]);
	const their = await crypto.subtle.importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []);
	const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: their }, pair.privateKey, 256);
	const hkdf = async (s, ikm, info, length) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), length * 8));
	const bytes = (text) => new TextEncoder().encode(text);
	const ikm = await hkdf(auth, secret, new Uint8Array([...bytes("WebPush: info\0"), ...mine, ...theirs]), 32);
	const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, bytes("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
	const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hkdf(salt, ikm, bytes("Content-Encoding: nonce\0"), 12) }, key, sealed.slice(21 + sealed[20])));
	assert.equal(new TextDecoder().decode(plain.slice(0, -1)), "hello");

	const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
	const calls = [];
	const env = make({
		VAPID_PUBLIC: b64(await crypto.subtle.exportKey("raw", vapid.publicKey)),
		VAPID_PRIVATE: (await crypto.subtle.exportKey("jwk", vapid.privateKey)).d,
		fetch: async (url, init) => { calls.push(init); return new Response(null, { status: 201 }); },
	});
	assert.equal((await call(env, "PUT", "push", subscription)).status, 200);
	const { id } = await call(env, "PUT", "destination", museum);
	await call(env, "DELETE", `destination?id=${id}`);
	await Promise.all(env.work);
	assert.equal(calls.length, 1);
	const [header, claims, signature] = calls[0].headers.authorization.match(/t=([^,]+)/)[1].split(".");
	assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, vapid.publicKey, unb64(signature), bytes(`${header}.${claims}`)));
});
test("a short map link is followed to Google only, with or without a slash before the question mark", async () => {
	const short = encodeURIComponent("https://maps.app.goo.gl/abc");
	const follow = (location) => call(make({ fetch: async () => new Response(null, { status: 302, headers: { location } }) }), "GET", `resolve?url=${short}`);
	const place = "https://maps.google.com?q=Te+Papa,+Wellington&ftid=0x1:0x2";
	assert.deepEqual(await follow(place), { status: 200, url: place });
	assert.equal((await follow("https://www.google.co.nz/maps/place/x")).status, 200);
	for (const bad of ["https://google.com.evil.example/?q=1", "https://evil.example/?https://google.com/", "http://google.com/maps"]) assert.equal((await follow(bad)).status, 502, bad);
});
