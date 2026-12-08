// Naming where trips start and end, for the phone: node --test scripts/test-trip-names.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const load = (file) => {
	const module = { exports: {} };
	const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
	new Function("module", "exports", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(module, module.exports);
	return module.exports;
};
const { knownName, nameFromLookup, fillNames, placeName, shortName, spotKey, topPlaces, LOOKUPS_PER_RUN, NAME_MAX } = load("src/lib/tripNames.ts");

const home = [172.6, -43.5];
const nearHome = [172.6015, -43.5]; // about 120 m east
const farAway = [172.7, -43.55];

test("a trip's end near a saved place takes its name, and Home wins over a favourite in the same spot", () => {
	const places = [{ name: "Home", coords: home }, { name: "Neighbour", coords: home }];
	assert.equal(knownName(nearHome, places), "Home");
	assert.equal(knownName(farAway, places), null);
	assert.equal(knownName(nearHome, [{ name: "Far", coords: farAway }, { name: "Close", coords: nearHome }]), "Close");
});

test("a looked-up spot is named after the business there, else its street and suburb", () => {
	const shop = { properties: { feature_type: "poi", name: "Countdown Hornby" }, geometry: { coordinates: [172.6003, -43.5] } };
	const distant = { properties: { feature_type: "poi", name: "Far Cafe" }, geometry: { coordinates: [172.61, -43.5] } };
	const address = { properties: { feature_type: "address", name: "12 Main Road", context: { street: { name: "Main Road" }, neighborhood: { name: "Hornby" } } }, geometry: { coordinates: home } };
	assert.equal(nameFromLookup(home, [distant, address, shop]), "Countdown Hornby");
	assert.equal(nameFromLookup(home, [distant, address]), "Main Road, Hornby");
	assert.equal(nameFromLookup(home, [{ properties: { feature_type: "locality", context: { locality: { name: "Sumner" } } } }]), "Sumner");
	assert.equal(nameFromLookup(home, []), null);
});

test("names are looked up a few at a time, remembered, and a failure stops the run", async () => {
	const cache = {};
	const asked = [];
	const points = Array.from({ length: LOOKUPS_PER_RUN + 3 }, (_, i) => [172 + i * 0.01, -43.5]);
	assert.equal(await fillNames(points, [], cache, async (p) => { asked.push(p); return `Spot ${asked.length}`; }), true);
	assert.equal(asked.length, LOOKUPS_PER_RUN);
	assert.equal(placeName(points[0], [], cache), "Spot 1");
	// Known places and remembered spots are not asked about again; nothing found is remembered too.
	asked.length = 0;
	await fillNames([points[0], home, points[LOOKUPS_PER_RUN]], [{ name: "Home", coords: home }], cache, async (p) => { asked.push(p); return null; });
	assert.deepEqual(asked, [points[LOOKUPS_PER_RUN]]);
	assert.equal(cache[spotKey(points[LOOKUPS_PER_RUN])], "");
	assert.equal(placeName(points[LOOKUPS_PER_RUN], [], cache), null);
	// Offline: the first failure stops the run and nothing is remembered for it.
	asked.length = 0;
	assert.equal(await fillNames(points.slice(-2), [], cache, async (p) => { asked.push(p); throw new Error("offline"); }), false);
	assert.equal(asked.length, 1);
	assert.equal(spotKey(points.at(-2)) in cache, false);
});

test("the places the car goes most are counted, busiest first, with a typical drive time", () => {
	const trip = (to, start, minutes) => ({ start, end: start + minutes * 60000, to });
	const trips = [trip(home, 0, 20), trip(farAway, 1e6, 10), trip(nearHome, 2e6, 30), trip(home, 3e6, 25), trip(farAway, 4e6, 12), trip([170, -45], 5e6, 5)];
	const places = topPlaces(trips, (p) => (p === home ? "Home" : null));
	assert.equal(places.length, 2); // a place driven to once is left out
	assert.deepEqual([places[0].name, places[0].visits, places[0].typicalS], ["Home", 3, 25 * 60]);
	assert.deepEqual([places[1].name, places[1].visits, places[1].lastAt], ["Unnamed place", 2, 4e6 + 12 * 60000]);
});

test("a place's name is never its whole address", () => {
	assert.equal(shortName("Countdown Hornby, 8 Chappie Place, Hornby, Christchurch 8042, New Zealand"), "Countdown Hornby");
	assert.equal(shortName("12 Main Road, Hornby, Christchurch 8042, New Zealand"), "12 Main Road");
	assert.equal(shortName("12, Main Road, Hornby"), "12 Main Road");
	assert.equal(shortName("Main Road, Hornby"), "Main Road, Hornby");
	assert.equal(shortName("Home"), "Home");
	const long = shortName("Westfield Riccarton Shopping Centre Car Park Building Level 3, 129 Riccarton Road");
	assert.ok(long.length <= NAME_MAX && long.endsWith("…"), long);
	assert.equal(long, "Westfield Riccarton Shopping…");
	// Saved and navigated-to places are shortened too, as well as looked-up ones.
	assert.equal(placeName(home, [{ name: "Sumner Beach, Esplanade, Sumner, Christchurch 8081", coords: home }], {}), "Sumner Beach");
});
