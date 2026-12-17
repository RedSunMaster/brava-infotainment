import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
async function compile(name, links = {}) {
	const source = await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
	let compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
	for (const [from, url] of Object.entries(links)) compiled = compiled.replaceAll(`"./${from}"`, JSON.stringify(url));
	return `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
}
const serviceUrl = await compile("serviceMode");
const { addFix, EMPTY_LOG, hashPin, visitSummary, readLog, SERVICE_LOG_KEY, SERVICE_LAST_KEY } = await import(serviceUrl);
const { restoreService, readProfiles, createProfile, switchProfile, deleteProfile, enterService, exitService, SERVICE_ID } = await import(await compile("profiles", { serviceMode: serviceUrl }));
const { dueList, dueTiles, odometerNow, readBook } = await import(await compile("logbook"));

function memory(initial = {}) {
	const map = new Map(Object.entries(initial));
	return { get length() { return map.size; }, key: i => [...map.keys()][i] ?? null, getItem: k => map.has(k) ? map.get(k) : null, setItem: (k, v) => void map.set(k, String(v)), removeItem: k => void map.delete(k), map };
}

test("service mode hides the driver's settings and the right PIN brings them back", () => {
	const store = memory({ "brava-saved-places": "{\"home\":1}", "brava-favourites": "[1]", "spotify_access_token": "t" });
	const owner = readProfiles(store).activeId;
	let state = enterService(store, "4821", 1000);
	assert.equal(state.activeId, SERVICE_ID);
	assert.equal(store.getItem("brava-saved-places"), null);
	assert.equal(store.getItem("brava-favourites"), null);
	assert.equal(store.getItem("spotify_access_token"), "t");
	assert.ok(!store.getItem("brava-profiles").includes("4821"), "the PIN is not stored as typed");
	// Survives a restart.
	assert.equal(readProfiles(store).activeId, SERVICE_ID);
	store.setItem("brava-saved-places", "{\"home\":\"garage\"}");
	assert.equal(exitService(store, "0000", 2000), null);
	assert.equal(readProfiles(store).activeId, SERVICE_ID);
	const result = exitService(store, "4821", 61 * 60 * 1000);
	assert.equal(result.state.activeId, owner);
	assert.equal(result.state.service, undefined);
	assert.equal(store.getItem("brava-saved-places"), "{\"home\":1}");
	assert.equal(store.getItem("brava-favourites"), "[1]");
	assert.ok(store.getItem(SERVICE_LAST_KEY));
	assert.equal(store.getItem(SERVICE_LOG_KEY), null);
});

test("the next service visit starts from defaults, not the last garage's settings", () => {
	const store = memory();
	enterService(store, "1111", 0);
	store.setItem("brava-climate-temp", "9");
	exitService(store, "1111", 1);
	enterService(store, "2222", 2);
	assert.equal(store.getItem("brava-climate-temp"), null);
});

test("profiles cannot be switched or the owner's deleted while in service mode", () => {
	const store = memory();
	const owner = readProfiles(store).activeId;
	const sam = createProfile(store, "Sam", "😎", "#16a34a").profiles[1].id;
	enterService(store, "1234", 0);
	assert.equal(switchProfile(store, sam).activeId, SERVICE_ID);
	assert.equal(deleteProfile(store, owner).profiles.length, 2);
	assert.equal(enterService(store, "9999", 5).service.startedAt, 0, "a second start keeps the first PIN");
	assert.equal(enterService(memory(), "12a4", 0).service, undefined);
});

test("the log counts driving and ignores standing still and GPS jumps", () => {
	const east = m => [172.6 + m / 81_000, -43.45];
	let log = EMPTY_LOG;
	for (let i = 0; i <= 100; i++) log = addFix(log, east(i * 15), 15, i * 1000);
	assert.ok(Math.abs(log.distanceM - 1500) < 15, String(log.distanceM));
	assert.equal(Math.round(log.maxSpeedMs), 15);
	const parked = log.distanceM;
	for (let i = 0; i < 60; i++) log = addFix(log, east(1500 + (i % 2) * 4), 0.2, 101_000 + i * 1000);
	assert.equal(log.distanceM, parked);
	log = addFix(log, east(60_000), 15, 162_000);
	assert.equal(log.distanceM, parked, "a 58 km jump in a second is not driving");
	// Fixes that arrive in a bunch, out of order, add nothing twice.
	assert.equal(addFix(log, east(0), 15, 100).distanceM, log.distanceM);
	assert.deepEqual(readLog("not json"), EMPTY_LOG);
});

test("the PIN hash depends on the salt", () => {
	assert.notEqual(hashPin("1234", "a"), hashPin("1234", "b"));
	assert.equal(hashPin("1234", "a"), hashPin("1234", "a"));
	assert.equal(visitSummary({ startedAt: 0, endedAt: 125 * 60_000, distanceM: 7400, maxSpeedMs: 22.8 }), "Driven 7.4 km, top speed 82 km/h, over 2 h 05 min");
});

test("the car reads the phone's reminders and works out what is due", () => {
	const book = readBook({ entries: [{ x: 1 }], reminders: { wof: "2027-01-01", rego: "nonsense", serviceKm: 150000 }, odometer: { km: 149200, carDistanceM: 1_000_000 } });
	assert.deepEqual(book.reminders, { wof: "2027-01-01", rego: undefined, serviceKm: 150000 });
	const odo = odometerNow(book, 1_300_000);
	assert.equal(odo, 149500);
	const due = dueList(book, odo, new Date(2026, 11, 7));
	assert.deepEqual(due.map(d => [d.title, d.detail, d.soon]), [["WOF", "Due in 25 days", true], ["Service", "Due in 500 km", true]]);
	assert.equal(readBook(null), null);
	assert.equal(readBook({ reminders: {} }), null);
});

test("the car's tiles say what is due, overdue or not set", () => {
	const book = { entries: [], reminders: { wof: "2026-12-01", serviceKm: 150000 }, odometer: null };
	const today = new Date(2026, 11, 7);
	assert.deepEqual(dueTiles(book, 149_500, today).map(t => [t.title, t.value, t.tone]), [["WOF", "6 days over", "overdue"], ["Rego", "Not set", "unset"], ["Service", "500 km", "soon"]]);
	assert.equal(dueTiles(book, 151_000, today)[2].value, "1,000 km over");
	assert.equal(dueTiles({ ...book, reminders: { rego: "2027-06-01" } }, null, today)[1].tone, "ok");
});

test("a power cut before browser storage flush still requires the PIN days later", () => {
	const store = memory({ "brava-home": "private" });
	const owner = readProfiles(store).activeId;
	const before = Object.fromEntries(store.map);
	let backup;
	enterService(store, "4567", 1000, value => { backup = JSON.stringify(value); });
	for (const data of [before, {}, { ...before, "brava-profiles": store.getItem("brava-profiles") }, Object.fromEntries(store.map)]) {
		const boot = memory(data);
		assert.equal(restoreService(boot, JSON.parse(backup)).activeId, SERVICE_ID);
		assert.equal(boot.getItem("brava-home"), null);
		const later = 1000 + 3 * 86400000;
		assert.equal(exitService(boot, "0000", later, () => assert.fail()), null);
		let cleared = false;
		assert.equal(exitService(boot, "4567", later, () => { cleared = true; }).state.activeId, owner);
		assert.ok(cleared);
		assert.equal(boot.getItem("brava-home"), "private");
		assert.equal(restoreService(boot, null).activeId, owner);
	}
});

test("a failed disk write leaves the current profile intact", () => {
	const store = memory({ "brava-home": "private" });
	const fail = () => { throw new Error("disk full"); };
	assert.throws(() => enterService(store, "4567", 1, fail), /disk full/);
	assert.equal(readProfiles(store).service, undefined);
	assert.equal(store.getItem("brava-home"), "private");
	enterService(store, "4567", 1);
	assert.throws(() => exitService(store, "4567", 2, fail), /disk full/);
	assert.equal(readProfiles(store).activeId, SERVICE_ID);
	assert.equal(store.getItem("brava-home"), null);
});

test("full browser storage cannot silently enable a temporary service profile", () => {
	const store = memory({ "brava-home": "private" });
	const owner = readProfiles(store).activeId;
	store.setItem = () => { throw new Error("quota"); };
	assert.throws(() => enterService(store, "4567", 1), /driver settings/);
	assert.equal(readProfiles(store).activeId, owner);
	assert.equal(store.getItem("brava-home"), "private");
});
