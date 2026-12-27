import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const src = join(dirname(fileURLToPath(import.meta.url)), "../src");

/** Loads a TypeScript module from src, with its relative imports loaded the same way unless `stubs` replaces them. */
function load(path, stubs = {}, cache = new Map()) {
	const file = join(src, `${path}.ts`);
	if (cache.has(file)) return cache.get(file).exports;
	const module = { exports: {} };
	cache.set(file, module);
	const compiled = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2021 } }).outputText;
	const localRequire = name => {
		if (name in stubs) return stubs[name];
		if (name.startsWith(".")) return load(join(dirname(path), name), stubs, cache);
		return require(name);
	};
	new Function("require", "module", "exports", compiled)(localRequire, module, module.exports);
	return module.exports;
}

const offline = load("lib/offlineMaps");

test("pmtiles tool file names match its GitHub releases", () => {
	assert.equal(offline.pmtilesAsset("v1.31.2", "linux", "x64"), "go-pmtiles_1.31.2_Linux_x86_64.tar.gz");
	assert.equal(offline.pmtilesAsset("v1.31.2", "win32", "x64"), "go-pmtiles_1.31.2_Windows_x86_64.zip");
	assert.equal(offline.pmtilesAsset("v1.31.2", "linux", "ia32"), undefined);
});

test("the newest Protomaps build is picked, ignoring anything that is not a daily build", () => {
	assert.equal(offline.latestProtomapsBuild([{ key: "20261206.pmtiles" }, { key: "20261207.pmtiles" }, { key: "notes.txt" }, {}]), "20261207.pmtiles");
	assert.equal(offline.latestProtomapsBuild(null), undefined);
});

test("Java versions are read from both the old and new styles of java -version", () => {
	assert.equal(offline.javaMajor('openjdk version "25.0.5" 2026-10-20'), 25);
	assert.equal(offline.javaMajor('java version "1.8.0_402"'), 8);
	assert.equal(offline.javaMajor('openjdk version "21" 2023-09-19'), 21);
	assert.equal(offline.javaMajor("command not found"), undefined);
});

test("route preferences become Valhalla costing options", () => {
	assert.equal(offline.valhallaCosting([]), undefined);
	assert.deepEqual(offline.valhallaCosting(["toll", "ferry", "unpaved"]), { auto: { use_tolls: 0, use_ferry: 0, exclude_unpaved: true } });
});

test("only connection problems are retried offline, not 'no route'", () => {
	assert.equal(offline.worthTryingOffline(new Error("Route calculation timed out. Try again.")), true);
	assert.equal(offline.worthTryingOffline(Object.assign(new Error("getaddrinfo ENOTFOUND api.mapbox.com"), { code: "ENOTFOUND" })), true);
	assert.equal(offline.worthTryingOffline(new Error("No drivable route was found for this location.")), false);
});

test("sizes read naturally", () => {
	assert.equal(offline.formatBytes(316e6), "316 MB");
	assert.equal(offline.formatBytes(1.43e9), "1.4 GB");
	assert.equal(offline.formatBytes(10), "1 MB");
});

/** A fake http module that answers Valhalla requests with `reply(body)` → [status, json], recording each request. */
function fakeValhalla(reply) {
	const requests = [];
	const http = { request(options, callback) {
		const request = new EventEmitter();
		let body = "";
		request.setTimeout = () => request;
		request.write = chunk => { body += chunk; };
		request.end = () => queueMicrotask(() => {
			const parsed = JSON.parse(body);
			requests.push({ options, body: parsed });
			const [status, json] = reply(parsed);
			const response = new EventEmitter();
			response.statusCode = status;
			callback(response);
			response.emit("data", JSON.stringify(json));
			response.emit("end");
		});
		return request;
	} };
	return { http, requests };
}

const trip = (shape, time = 60) => ({ legs: [{ shape, summary: { time }, maneuvers: [{ instruction: "Drive north.", length: 1.2, time, begin_shape_index: 0, type: 1 }] }] });
// "_ibE_ibE_ibE_ibE" is polyline6 for two points; its exact values do not matter here.
const SHAPE = "_ibE_ibE_ibE_ibE";

function routingWith({ mapbox, valhalla }) {
	const fake = fakeValhalla(valhalla);
	const mapboxStub = {
		getMapboxRoute: async () => mapbox(),
		getMapboxRoutes: async () => [await mapbox()],
	};
	const routing = load("lib/routing", { http: fake.http, "./mapboxDirections": mapboxStub });
	return { routing, requests: fake.requests };
}

test("a route comes from Mapbox while it answers, and offline routing is not asked", async () => {
	const { routing, requests } = routingWith({ mapbox: async () => ({ coords: [[1, 1]], maneuvers: [] }), valhalla: () => [200, { trip: trip(SHAPE) }] });
	const route = await routing.getRoute([172.6, -43.5], [172.7, -43.4], "mapbox");
	assert.equal(route.offline, undefined);
	assert.equal(requests.length, 0);
});

test("with no connection, the route comes from offline routing, with preferences and heading passed on", async () => {
	const { routing, requests } = routingWith({ mapbox: async () => { throw new Error("getaddrinfo ENOTFOUND api.mapbox.com"); }, valhalla: () => [200, { trip: trip(SHAPE, 90) }] });
	const route = await routing.getRoute([172.6, -43.5], [172.7, -43.4], "mapbox", [], undefined, { avoid: ["toll"], headingDeg: 370 });
	assert.equal(route.offline, true);
	assert.deepEqual(route.legSeconds, [90]);
	assert.equal(route.maneuvers[0].instruction, "Drive north.");
	assert.equal(requests[0].options.hostname, "127.0.0.1");
	assert.equal(requests[0].options.port, 8002);
	assert.deepEqual(requests[0].body.costing_options, { auto: { use_tolls: 0 } });
	assert.equal(requests[0].body.locations[0].heading, 10);
});

test("offline alternatives are asked for and returned after the best route", async () => {
	const { routing, requests } = routingWith({ mapbox: async () => { throw new Error("Route calculation timed out. Try again."); }, valhalla: () => [200, { trip: trip(SHAPE, 60), alternates: [{ trip: trip(SHAPE, 75) }] }] });
	const routes = await routing.getRoutes([172.6, -43.5], [172.7, -43.4], "mapbox");
	assert.equal(requests[0].body.alternates, 2);
	assert.deepEqual(routes.map(route => route.legSeconds[0]), [60, 75]);
});

test("Mapbox saying there is no route is final: offline routing is not tried", async () => {
	const { routing, requests } = routingWith({ mapbox: async () => { throw new Error("No drivable route was found for this location."); }, valhalla: () => [200, { trip: trip(SHAPE) }] });
	await assert.rejects(routing.getRoute([172.6, -43.5], [172.7, -43.4], "mapbox"), /No drivable route/);
	assert.equal(requests.length, 0);
});

test("when offline routing is not set up either, Mapbox's connection error is the one shown", async () => {
	const { routing } = routingWith({ mapbox: async () => { throw new Error("Route calculation timed out. Try again."); }, valhalla: () => [503, {}] });
	await assert.rejects(routing.getRoute([172.6, -43.5], [172.7, -43.4], "mapbox"), /timed out/);
});

test("offline routing finding no road says so, instead of the connection error", async () => {
	const { routing } = routingWith({ mapbox: async () => { throw new Error("Route calculation timed out. Try again."); }, valhalla: () => [400, { error_code: 442, error: "No path could be found for input" }] });
	await assert.rejects(routing.getRoute([172.6, -43.5], [172.7, -43.4], "mapbox"), error => /No drivable route/.test(error.message) && !offline.noRoadThere(error), "Mapbox may still know one");
	assert.ok(offline.noRoadThere(new Error("No drivable route was found for this location.")));
	assert.ok(!offline.noRoadThere(new Error("Route calculation timed out. Try again.")));
});

test("offline reverse geocoding formats Photon POI and street results", () => {
	assert.equal(offline.photonReverseQuery([172.6362, -43.5321]), "lon=172.6362&lat=-43.5321&lang=en&limit=1");
	assert.deepEqual(
		offline.formatPhotonReverse({ features: [{ properties: { name: "Hagley Park", street: "Riccarton Ave", city: "Christchurch" } }] }),
		{ placeName: "Hagley Park", address: "Riccarton Ave, Christchurch" },
	);
	assert.deepEqual(
		offline.formatPhotonReverse({ features: [{ properties: { housenumber: "42", street: "Papanui Rd", district: "Merivale" } }] }),
		{ placeName: "42 Papanui Rd", address: "Merivale" },
	);
	assert.equal(offline.formatPhotonReverse({ features: [] }), null);
});
