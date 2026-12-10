import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/savedTrip.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { parseTrip, TRIP_MAX_AGE_MS } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const trip = { coords: [172.6, -43.5], buildingCoords: [172.6, -43.5], name: "Work", stops: [{ coords: [172.5, -43.4], name: "Fuel" }], savedAt: 1000 };
test("a recent trip is resumed with its stops", () => {
 assert.deepEqual(parseTrip(JSON.stringify(trip), 2000), trip);
});
test("stops saved before they had names are still resumed", () => {
 assert.deepEqual(parseTrip(JSON.stringify({ ...trip, stops: [[172.5, -43.4]] }), 2000).stops, [{ coords: [172.5, -43.4], name: "Stop" }]);
 assert.equal(parseTrip(JSON.stringify({ ...trip, stops: [{ name: "no position" }] }), 2000), null);
});
test("an old, missing or damaged trip is not", () => {
 assert.equal(parseTrip(JSON.stringify(trip), 1000 + TRIP_MAX_AGE_MS), null);
 assert.equal(parseTrip(null, 2000), null);
 assert.equal(parseTrip("{", 2000), null);
 assert.equal(parseTrip(JSON.stringify({ ...trip, coords: [1] }), 2000), null);
 assert.equal(parseTrip(JSON.stringify({ ...trip, savedAt: undefined }), 2000), null);
});
