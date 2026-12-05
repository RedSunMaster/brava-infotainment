// The phone and car exchanges beyond the destination: node --test scripts/test-relay-extras.mjs
import assert from "node:assert/strict";
import test from "node:test";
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
