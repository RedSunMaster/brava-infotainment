import assert from "node:assert/strict";
import test from "node:test";
import { handle, EXPIRY_MS } from "../relay/worker.mjs";
import { memoryDb } from "../relay/local.mjs";

const CODE = "ABCD1234EFGH5678";
const call = (env, method, { code = CODE, body, query = "", now = 1000 } = {}) =>
	handle(new Request(`http://relay/destination${query}`, { method, headers: { authorization: `Bearer ${code}` }, body }), env, now);
const place = JSON.stringify({ name: "Museum", lat: -43.53, lng: 172.63 });
const waiting = async (env, options) => (await (await call(env, "GET", options)).json()).destination;

test("a sent destination is collected only with the same code", async () => {
	const env = { DB: memoryDb() };
	assert.equal((await call(env, "PUT", { body: place })).status, 200);
	assert.equal((await waiting(env)).name, "Museum");
	assert.equal((await waiting(env, { code: "abcd-1234-efgh-5678" })).name, "Museum");
	assert.equal(await waiting(env, { code: "ZZZZ1234EFGH5678" }), null);
});
test("it expires, and removing an older one keeps the newer", async () => {
	const env = { DB: memoryDb() };
	const first = await (await call(env, "PUT", { body: place })).json();
	await call(env, "PUT", { body: place });
	await call(env, "DELETE", { query: `?id=${first.id}` });
	const current = await waiting(env);
	assert.ok(current);
	assert.equal(await waiting(env, { now: 1000 + EXPIRY_MS }), null);
	await call(env, "DELETE", { query: `?id=${current.id}` });
	assert.equal(await waiting(env), null);
});
test("bad codes and bad destinations are refused", async () => {
	const env = { DB: memoryDb() };
	assert.equal((await call(env, "GET", { code: "short" })).status, 401);
	for (const body of ["nope", "{}", '{"name":"x","lat":91,"lng":0}', '{"name":"","lat":0,"lng":0}'])
		assert.equal((await call(env, "PUT", { body })).status, 400, body);
});
test("stats are kept per car and oversized ones refused", async () => {
	const env = { DB: memoryDb() };
	const stats = (method, body, code = CODE) => handle(new Request("http://relay/stats", { method, headers: { authorization: `Bearer ${code}` }, body }), env, 5);
	assert.equal((await stats("PUT", '{"profile":"Sam"}')).status, 200);
	assert.deepEqual(await (await stats("GET")).json(), { stats: { profile: "Sam" }, updated: 5 });
	assert.equal((await (await stats("GET", undefined, "ZZZZ1234EFGH5678")).json()).stats, null);
	assert.equal((await stats("PUT", JSON.stringify({ a: "x".repeat(50000) }))).status, 400);
	assert.equal((await stats("PUT", "[1]")).status, 400);
});
test("the car's location is kept, with only the expected fields", async () => {
	const env = { DB: memoryDb() };
	const location = (method, body) => handle(new Request("http://relay/location", { method, headers: { authorization: `Bearer ${CODE}` }, body }), env, 7);
	assert.equal((await location("PUT", '{"lat":-43.5,"lng":172.6,"heading":90,"extra":1}')).status, 200);
	assert.deepEqual(await (await location("GET")).json(), { location: { lat: -43.5, lng: 172.6, heading: 90 }, updated: 7 });
	assert.equal((await location("PUT", '{"lat":100,"lng":0}')).status, 400);
});
test("unpairing removes everything for that code only", async () => {
	const env = { DB: memoryDb() };
	const other = "ZZZZ1234EFGH5678";
	for (const code of [CODE, other]) await call(env, "PUT", { code, body: place });
	await handle(new Request("http://relay/car", { method: "DELETE", headers: { authorization: `Bearer ${CODE}` } }), env, 1000);
	const { results } = await env.DB.prepare("SELECT kind FROM docs WHERE kind <> ?").bind("stops").all();
	assert.deepEqual(results.map((row) => row.kind), ["unpaired"]);
	assert.ok(await waiting(env, { code: other }));
});
test("a code the car has ended is refused from then on, but ending it again is not", async () => {
	const env = { DB: memoryDb() };
	const request = async (method, path, body) => { const reply = await handle(new Request(`http://relay/${path}`, { method, headers: { authorization: `Bearer ${CODE}` }, body }), env, 1000); return [reply.status, (await reply.json()).error]; };
	assert.equal((await request("PUT", "location", '{"lat":1,"lng":2}'))[0], 200);
	assert.deepEqual(await request("DELETE", "car"), [200, undefined]);
	for (const [method, path, body] of [["GET", "destination"], ["PUT", "destination", place], ["PUT", "location", '{"lat":1,"lng":2}'], ["GET", "stats"], ["GET", "logbook"], ["PUT", "logbook", '{"entries":[],"reminders":{}}'], ["POST", "watch"]])
		assert.deepEqual(await request(method, path, body), [410, "unpaired"], `${method} ${path}`);
	assert.deepEqual(await request("DELETE", "car"), [200, undefined]);
	assert.equal((await request("GET", "config"))[0], 200);
});
test("an unpairing that fails part way changes nothing, so it can be tried again", async () => {
	const env = { DB: memoryDb() };
	const request = (method, path, body) => handle(new Request(`http://relay/${path}`, { method, headers: { authorization: `Bearer ${CODE}` }, body }), env, 1000);
	await request("PUT", "location", '{"lat":1,"lng":2}');
	const { prepare } = env.DB;
	env.DB.prepare = (sql) => prepare(sql.startsWith("DELETE FROM fog") ? "DELETE FROM fog WHERE nothing = ?" : sql);
	await assert.rejects(request("DELETE", "car"));
	env.DB.prepare = prepare;
	assert.deepEqual((await (await request("GET", "location")).json()).location, { lat: 1, lng: 2, heading: 0 });
	assert.equal((await request("DELETE", "car")).status, 200);
	assert.equal((await request("GET", "location")).status, 410);
});
test("a large explored map is kept, junk and oversized ones refused, and unpairing removes it", async () => {
	const env = { DB: memoryDb() };
	const request = (method, path = "fog", body) => handle(new Request(`http://relay/${path}`, { method, headers: { authorization: `Bearer ${CODE}` }, body }), env, 9);
	const data = "A".repeat(500000);
	assert.equal((await request("PUT", "fog", JSON.stringify({ data }))).status, 200);
	assert.equal((await (await request("GET")).json()).fog.data.length, data.length);
	for (const body of ['{"data":"<script>"}', "{}", JSON.stringify({ data: "A".repeat(1600000) })]) assert.equal((await request("PUT", "fog", body)).status, 400);
	await request("DELETE", "car");
	assert.equal(await env.DB.prepare("SELECT car FROM fog WHERE updated > ?").bind(0).first(), null);
});
