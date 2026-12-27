// Spotify sign-in from a phone and Passenger DJ: node --test scripts/test-relay-guests.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { handle } from "../relay/worker.mjs";
import { memoryDb } from "../relay/local.mjs";
import { ASK_MS, clearGuests, CODE_MS, LIVE_MS, MAX_PENDING, SESSION_MS } from "../relay/guests.mjs";

const HOST = "a".repeat(32), STATE = "b".repeat(32);
const URI = `spotify:track:${"x".repeat(22)}`;
const send = (env, method, path, body, { token, now = 1000 } = {}) =>
	handle(new Request(`http://relay/${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) }), env, now);
const call = async (...args) => { const response = await send(...args); return { status: response.status, ...(await response.json()) }; };
const make = () => ({ DB: memoryDb() });
const id = (n) => n.toString(16).padStart(16, "0");

test("a sign-in code is collected once, and only with its state", async () => {
	const env = make();
	assert.equal((await send(env, "GET", `spotify/callback?code=abc&state=${STATE}`)).status, 200);
	assert.equal((await call(env, "GET", "spotify/code", undefined, { token: "c".repeat(32) })).code, null);
	assert.equal((await call(env, "GET", "spotify/code", undefined, { token: STATE })).code, "abc");
	assert.equal((await call(env, "GET", "spotify/code", undefined, { token: STATE })).code, null);
	assert.equal((await send(env, "GET", "spotify/callback?error=access_denied&state=" + STATE)).status, 400);
});
test("an old sign-in code is not handed out", async () => {
	const env = make();
	await send(env, "GET", `spotify/callback?code=abc&state=${STATE}`);
	assert.equal((await call(env, "GET", "spotify/code", undefined, { token: STATE, now: 1000 + CODE_MS })).code, null);
});
test("a passenger's search and add reach the car, and the answers come back", async () => {
	const env = make();
	const { guest } = await call(env, "PUT", "dj/host", { now: { title: "Song", artists: "A" }, added: [] }, { token: HOST });
	await call(env, "POST", "dj/guest", { type: "search", q: "abba", id: id(1) }, { token: guest });
	await call(env, "POST", "dj/guest", { type: "add", uri: URI, name: "Waterloo", id: id(2) }, { token: guest });
	const { requests } = await call(env, "PUT", "dj/host", { answers: [] }, { token: HOST });
	assert.deepEqual(requests.map((item) => item.type).sort(), ["add", "search"]);
	await call(env, "PUT", "dj/host", { added: [{ uri: URI, name: "Waterloo" }], answers: [{ id: id(1), results: [{ uri: URI, name: "Waterloo" }] }, { id: id(2) }] }, { token: HOST });
	const seen = await call(env, "GET", `dj/guest?ids=${id(1)},${id(2)}`, undefined, { token: guest });
	assert.equal(seen.answers[id(1)].results[0].name, "Waterloo");
	assert.equal(seen.added.length, 1);
	assert.equal((await call(env, "PUT", "dj/host", {}, { token: HOST })).requests.length, 0);
});
test("passengers cannot act as the car, flood it, add odd things or use an ended session", async () => {
	const env = make();
	const { guest } = await call(env, "PUT", "dj/host", {}, { token: HOST });
	assert.notEqual(guest, HOST);
	assert.equal((await call(env, "PUT", "dj/host", {}, { token: guest })).requests.length, 0);
	assert.equal((await call(env, "POST", "dj/guest", { type: "add", uri: "spotify:playlist:x", name: "x", id: id(1) }, { token: guest })).status, 400);
	for (let n = 0; n < MAX_PENDING; n++) await call(env, "POST", "dj/guest", { type: "search", q: "a", id: id(n) }, { token: guest });
	assert.equal((await call(env, "POST", "dj/guest", { type: "search", q: "a", id: id(99) }, { token: guest })).status, 429);
	assert.equal((await call(env, "GET", "dj/guest", undefined, { token: guest, now: 1000 + SESSION_MS })).status, 410);
	await call(env, "DELETE", "dj/host", undefined, { token: HOST });
	assert.equal((await call(env, "GET", "dj/guest", undefined, { token: guest })).status, 410);
});
test("a car out of range keeps its session, and what was asked before the gap is not done late", async () => {
	const env = make();
	const { guest } = await call(env, "PUT", "dj/host", {}, { token: HOST });
	await call(env, "POST", "dj/guest", { type: "add", uri: URI, name: "Waterloo", id: id(1) }, { token: guest });
	const later = 1000 + LIVE_MS * 5;
	assert.equal((await call(env, "GET", "dj/guest", undefined, { token: guest, now: later })).status, 503);
	assert.equal((await call(env, "POST", "dj/guest", { type: "search", q: "a", id: id(2) }, { token: guest, now: later })).status, 503);
	await clearGuests(env, later);
	assert.equal((await call(env, "GET", "dj/guest", undefined, { token: guest, now: later })).status, 503);
	assert.deepEqual((await call(env, "PUT", "dj/host", {}, { token: HOST, now: later })).requests, []);
	assert.equal((await call(env, "GET", "dj/guest", undefined, { token: guest, now: later })).status, 200);
	await call(env, "POST", "dj/guest", { type: "search", q: "a", id: id(3) }, { token: guest, now: later });
	assert.equal((await call(env, "PUT", "dj/host", {}, { token: HOST, now: later + ASK_MS - 1 })).requests.length, 1);
	assert.equal((await call(env, "PUT", "dj/host", {}, { token: HOST, now: later + ASK_MS })).requests.length, 0);
	await clearGuests(env, later + ASK_MS + SESSION_MS + 1);
	assert.equal((await call(env, "GET", "dj/guest", undefined, { token: guest, now: later })).status, 410);
});
test("the passengers' page is served and its script parses", async () => {
	const page = await (await send(make(), "GET", "dj")).text();
	assert.doesNotThrow(() => new Function(page.split("<script>")[1].split("</script>")[0]));
});
