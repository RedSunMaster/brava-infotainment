// Shared places and the logbook's sums: node --test scripts/test-phone-extras.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const load = (file) => {
	const module = { exports: {} };
	const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
	new Function("module", "exports", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module, module.exports);
	return module.exports;
};
const { readShared } = load("webapp/shared.ts");
const { odometerNow, economy, dueList } = load("src/lib/logbook.ts");

test("a shared link gives the pin, not just where the map was looking", () => {
	assert.deepEqual(readShared("", "", "https://www.google.com/maps/place/Te+Papa/@-41.1,174.1,17z/data=!3d-41.29!4d174.78"), { kind: "place", name: "Te Papa", coords: [174.78, -41.29] });
	assert.deepEqual(readShared("Cafe", "geo:-43.5,172.6", "").coords, [172.6, -43.5]);
	assert.equal(readShared("", "Te Papa\nhttps://maps.app.goo.gl/abc123", "").kind, "short");
	assert.deepEqual(readShared("", "12 High Street, Lyttelton", ""), { kind: "search", query: "12 High Street, Lyttelton" });
	assert.equal(readShared("", "", ""), null);
});
test("the odometer counts on from the last reading and never backwards", () => {
	const book = { entries: [], reminders: {}, odometer: { km: 1000, carDistanceM: 5000 } };
	assert.equal(odometerNow(book, 25000), 1020);
	assert.equal(odometerNow(book, 0), 1000);
	assert.equal(odometerNow({ ...book, odometer: null }, 1), null);
});
test("economy ignores the first fill's fuel, and reminders warn when close", () => {
	assert.ok(Math.abs(economy([{ type: "fuel", odo: 100, litres: 40 }, { type: "fuel", odo: 600, litres: 35 }]) - 7) < 1e-9);
	const due = dueList({ reminders: { wof: "2026-12-20", rego: "2026-11-30", serviceKm: 20000 } }, 10000, new Date(2026, 11, 6));
	assert.deepEqual(due.map((d) => [d.detail, d.soon]), [["Due in 14 days", true], ["Overdue by 6 days", true], ["Due in 10000 km", false]]);
});
