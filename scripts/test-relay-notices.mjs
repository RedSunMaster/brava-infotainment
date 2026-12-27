// Trip summaries and "Your car is on" around long dead zones: node --test scripts/test-relay-notices.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { handle } from "../relay/worker.mjs";
import { memoryDb } from "../relay/local.mjs";
import { QUIET_MS, sweep } from "../relay/notices.mjs";
import { b64 } from "../relay/push.mjs";

const MINUTE = 60 * 1000;
const START = Date.UTC(2026, 11, 14, 0, 0);
/** A relay with one phone subscribed, counting the notifications it sends. */
async function subscribed() {
	const phone = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
	const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
	const env = { DB: memoryDb(), sent: 0, VAPID_PUBLIC: b64(await crypto.subtle.exportKey("raw", vapid.publicKey)), VAPID_PRIVATE: (await crypto.subtle.exportKey("jwk", vapid.privateKey)).d };
	env.fetch = async () => { env.sent++; return new Response(null, { status: 201 }); };
	const put = async (path, body, now) => {
		const work = [];
		const reply = await handle(new Request(`http://relay/${path}`, { method: "PUT", headers: { authorization: "Bearer ABCD1234EFGH5678" }, body: JSON.stringify(body) }), env, now, (item) => work.push(item));
		assert.equal(reply.status, 200);
		await Promise.all(work);
	};
	await put("push", { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: b64(await crypto.subtle.exportKey("raw", phone.publicKey)), auth: b64(new Uint8Array(16)) } }, START);
	const trip = (km, minutes, open) => put("stats", { profile: "A", tripStates: true, recentTrips: [{ start: START, end: START + minutes * MINUTE, distanceM: km * 1000, movingS: minutes * 60, ...(open ? { open } : {}) }] }, START + minutes * MINUTE);
	const at = (lat, minutes) => put("location", { lat, lng: 172, heading: 0 }, START + minutes * MINUTE);
	return { env, trip, at, sweep: (minutes) => sweep(env, START + minutes * MINUTE) };
}

test("a trip announced in a dead zone is announced again when it finishes much longer, and then never again", async () => {
	const { env, trip, sweep } = await subscribed();
	await trip(9, 10, true);
	await sweep(25);
	assert.equal(env.sent, 0, "a quarter of an hour without signal is not the end of a trip");
	await sweep(10 + QUIET_MS / MINUTE);
	assert.equal(env.sent, 1);
	await trip(60, 70, true);
	assert.equal(env.sent, 1, "under way again");
	await trip(80, 90, false);
	assert.equal(env.sent, 2);
	await trip(80, 91, false);
	await sweep(200);
	assert.equal(env.sent, 2);
});
test("a trip filed on the next start is not announced again for the minute it was missing", async () => {
	const { env, trip, sweep } = await subscribed();
	await trip(9, 10, true);
	await sweep(45);
	await trip(10.5, 46, false);
	assert.equal(env.sent, 1);
});
test("trips announced before their length was kept stay announced", async () => {
	const { env, trip } = await subscribed();
	await trip(9, 10, false);
	await env.DB.prepare("UPDATE docs SET body = ? WHERE kind = ?").bind(JSON.stringify({ starts: [START] }), "summarised").run();
	await trip(80, 90, false);
	assert.equal(env.sent, 1);
});
test("coming out of a dead zone is not the car being started, but starting it where it stopped is", async () => {
	const drive = async (open, lat, minutes) => {
		const { env, trip, at } = await subscribed();
		await trip(9, 10, open);
		const before = env.sent;
		await at(-43, 10);
		await at(lat, minutes);
		return env.sent - before;
	};
	assert.equal(await drive(true, -43.4, 40), 0, "44 km down the road half an hour later");
	assert.equal(await drive(true, -43.001, 40), 1, "switched off part way through a trip");
	assert.equal(await drive(true, -43.4, 600), 1, "the next day");
	assert.equal(await drive(false, -43.4, 40), 1, "its trip had finished");
});
