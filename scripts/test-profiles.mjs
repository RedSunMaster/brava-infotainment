import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const transpile = async (name) => ts.transpileModule(await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
const serviceUrl = `data:text/javascript;base64,${Buffer.from(await transpile("serviceMode")).toString("base64")}`;
const compiled = (await transpile("profiles")).replaceAll('"./serviceMode"', JSON.stringify(serviceUrl));
const { readProfiles, switchProfile, createProfile, updateProfile, deleteProfile, MAX_PROFILES } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

function memory(initial = {}) {
	const map = new Map(Object.entries(initial));
	return { get length() { return map.size; }, key: i => [...map.keys()][i] ?? null, getItem: k => map.has(k) ? map.get(k) : null, setItem: (k, v) => void map.set(k, String(v)), removeItem: k => void map.delete(k), map };
}

test("first run makes one Driver profile that keeps the settings already on the device", () => {
	const store = memory({ "brava-climate-temp": "21", "spotify_access_token": "t" });
	const state = readProfiles(store);
	assert.equal(state.profiles.length, 1);
	assert.equal(state.profiles[0].name, "Driver");
	assert.equal(store.getItem("brava-climate-temp"), "21");
	assert.equal(readProfiles(store).activeId, state.activeId);
});

test("switching swaps every brava setting and leaves the Spotify sign-in alone", () => {
	const store = memory({ "brava-climate-temp": "21", "brava.theme": "dark", "spotify_access_token": "token" });
	const first = readProfiles(store).activeId;
	let state = createProfile(store, "Sam", "😎", "#16a34a");
	const sam = state.profiles[1].id;
	state = switchProfile(store, sam);
	assert.equal(state.activeId, sam);
	assert.equal(store.getItem("brava-climate-temp"), null); // Sam starts from defaults
	assert.equal(store.getItem("brava.theme"), null);
	assert.equal(store.getItem("spotify_access_token"), "token");
	store.setItem("brava-climate-temp", "17");
	store.setItem("brava-favourites", "[1]");
	switchProfile(store, first);
	assert.equal(store.getItem("brava-climate-temp"), "21");
	assert.equal(store.getItem("brava-favourites"), null);
	switchProfile(store, sam);
	assert.equal(store.getItem("brava-climate-temp"), "17");
	assert.equal(store.getItem("brava-favourites"), "[1]");
	assert.equal(store.getItem("brava.theme"), null);
});

test("the Spotify account and music player set-up are the same in every profile", () => {
	const store = memory({ "spotify_access_token": "t", "spotify_token_expiry": "9", "spotify_refresh_token": "r", "brava-spotify-volume": "40", "brava-inapp-player": "false", "brava-resume-music": "true", "brava-climate-temp": "21" });
	const first = readProfiles(store).activeId;
	const sam = createProfile(store, "Sam", "😎", "#000").profiles[1].id;
	switchProfile(store, sam);
	for (const [key, value] of [["spotify_access_token", "t"], ["spotify_token_expiry", "9"], ["spotify_refresh_token", "r"], ["brava-spotify-volume", "40"], ["brava-inapp-player", "false"], ["brava-resume-music", "true"]]) assert.equal(store.getItem(key), value, key);
	assert.equal(store.getItem("brava-climate-temp"), null);
	store.setItem("brava-spotify-volume", "70");
	switchProfile(store, first);
	assert.equal(store.getItem("brava-spotify-volume"), "70");
	assert.equal(store.getItem("brava-climate-temp"), "21");
});

test("edit, limits and delete rules", () => {
	const store = memory();
	const first = readProfiles(store).activeId;
	let state = createProfile(store, "  A   very long name that goes on  ", "🐶", "#dc2626");
	assert.ok(state.profiles[1].name.length <= 16);
	assert.deepEqual(createProfile(store, "   ", "🐶", "#fff").profiles.length, 2); // blank name refused
	const id = state.profiles[1].id;
	state = updateProfile(store, id, { name: "Pat", avatar: "🦊" });
	assert.equal(state.profiles[1].name, "Pat");
	assert.equal(updateProfile(store, id, { name: " " }).profiles[1].name, "Pat");
	assert.equal(deleteProfile(store, first).profiles.length, 2); // active one stays
	store.setItem("brava-profile-data:" + id, "{}");
	assert.equal(deleteProfile(store, id).profiles.length, 1);
	assert.equal(store.getItem("brava-profile-data:" + id), null);
	assert.equal(deleteProfile(store, first).profiles.length, 1); // never the last
	for (let i = 0; i < 12; i++) state = createProfile(store, `P${i}`, "🙂", "#000");
	assert.equal(state.profiles.length, MAX_PROFILES);
});

test("damaged saved data falls back to a fresh profile", () => {
	const store = memory({ "brava-profiles": "{nope" });
	assert.equal(readProfiles(store).profiles.length, 1);
});

const { profilesBackup, restoreLostProfiles, SHARED_KEYS } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
/** Storage with room for `limit` characters, like the browser's. */
function limited(limit, initial = {}) {
	const store = memory(initial);
	const set = store.setItem;
	store.setItem = (key, value) => {
		let used = key.length + String(value).length;
		for (const [other, held] of store.map) if (other !== key) used += other.length + held.length;
		if (used > limit) throw new Error("QuotaExceededError");
		set(key, value);
	};
	return store;
}

test("with no room to keep the current driver's settings, nothing is switched", () => {
	const store = limited(5000);
	store.setItem("brava-saved-places", "home");
	const first = readProfiles(store).activeId;
	const sam = createProfile(store, "Sam", "😎", "#000").profiles[1].id;
	store.setItem("brava-big", "x".repeat(3000));
	const before = Object.fromEntries(store.map);
	assert.equal(switchProfile(store, sam).activeId, first);
	assert.deepEqual(Object.fromEntries(store.map), before);
	store.removeItem("brava-big");
	assert.equal(switchProfile(store, sam).activeId, sam);
	assert.equal(switchProfile(store, first).activeId, first);
	assert.equal(store.getItem("brava-saved-places"), "home");
});

test("a profile's settings are not held twice, so they fit when it is switched back to", () => {
	const store = limited(5000);
	const first = readProfiles(store).activeId;
	const sam = createProfile(store, "Sam", "😎", "#000").profiles[1].id;
	for (const [mine, theirs] of [[first, sam], [sam, first]]) {
		assert.equal(readProfiles(store).activeId, mine);
		store.setItem("brava-voice", mine + "x".repeat(1400));
		assert.equal(switchProfile(store, theirs).activeId, theirs);
		assert.equal(store.getItem(`brava-profile-data:${theirs}`), null);
	}
	assert.equal(store.getItem("brava-voice"), first + "x".repeat(1400));
	switchProfile(store, sam);
	assert.equal(store.getItem("brava-voice"), sam + "x".repeat(1400));
});

test("suburb outlines and place names are held once for every profile", () => {
	const store = memory({ "brava-suburb-outlines": "[1]", "brava-suburb-misses": "{}", "brava-trip-names": "{}", "brava-car-distance": "{}" });
	readProfiles(store);
	const sam = createProfile(store, "Sam", "😎", "#000").profiles[1].id;
	switchProfile(store, sam);
	assert.equal(store.getItem("brava-suburb-outlines"), "[1]");
	assert.ok(![...store.map].some(([key, value]) => key.startsWith("brava-profile-data:") && value.includes("suburb")));
	for (const key of ["brava-trip-names", "brava-car-distance"]) assert.ok(SHARED_KEYS.includes(key), key);
});

/** Two drivers with a home each, Sam driving, and the text the car would have backed up. */
function twoDrivers() {
	const store = memory({ "brava-saved-places": "home", "brava-favourites": "[1]", "brava-climate-temp": "21" });
	const first = readProfiles(store).activeId;
	const sam = createProfile(store, "Sam", "😎", "#000").profiles[1].id;
	const state = switchProfile(store, sam);
	const make = profilesBackup(store, state);
	store.setItem("brava-saved-places", "sam's");
	return { store, first, sam, state, make };
}

test("lost profiles come back with their ids, saved places and favourites", () => {
	const { first, sam, state, make } = twoDrivers();
	for (const lost of [{}, { "brava-profiles": "{nope" }, { "brava-profiles": "" }]) {
		const store = memory(lost);
		restoreLostProfiles(store, () => ({ backup: JSON.parse(make()), driveIds: ["zzz"] }));
		assert.deepEqual(readProfiles(store), state);
		assert.equal(store.getItem("brava-saved-places"), "sam's");
		assert.equal(switchProfile(store, first).activeId, first);
		assert.equal(store.getItem("brava-saved-places"), "home");
		assert.equal(store.getItem("brava-favourites"), "[1]");
		switchProfile(store, sam);
		assert.equal(store.getItem("brava-saved-places"), "sam's");
	}
});

test("a backup never replaces profiles or settings that are still there", () => {
	const { store, make } = twoDrivers();
	const text = make();
	store.setItem("brava-saved-places", "newer");
	const before = Object.fromEntries(store.map);
	restoreLostProfiles(store, () => assert.fail("not even looked for"));
	assert.deepEqual(Object.fromEntries(store.map), before);
	store.removeItem("brava-profiles");
	restoreLostProfiles(store, () => ({ backup: JSON.parse(text), driveIds: [] }));
	assert.equal(store.getItem("brava-saved-places"), "newer");
});

test("with no backup either, the drivers with trips saved are taken up again rather than left behind", () => {
	for (const backup of [null, {}, { state: { profiles: "x" } }, { state: { profiles: [{ id: 1 }] } }]) {
		const store = memory({ "brava-saved-places": "home" });
		restoreLostProfiles(store, () => ({ backup, driveIds: ["abc", "service", "def"] }));
		const state = readProfiles(store);
		assert.equal(state.activeId, "abc");
		assert.deepEqual(state.profiles.map(item => [item.id, item.name]), [["abc", "Driver"], ["def", "Driver 2"]]);
		assert.equal(store.getItem("brava-saved-places"), "home");
	}
	const fresh = memory();
	restoreLostProfiles(fresh, () => ({ backup: null, driveIds: [] }));
	assert.equal(fresh.length, 0, "a first run is left to start as it always has");
});

test("one driver's settings are never backed up as another's", () => {
	const { store, first, state, make } = twoDrivers();
	switchProfile(store, first);
	assert.equal(make(), null, "the settings in use are no longer this profile's");
	assert.equal(profilesBackup(store, { ...state, activeId: "service", service: {} })(), null);
});
