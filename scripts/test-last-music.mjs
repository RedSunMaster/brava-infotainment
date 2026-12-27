// The car's own music comes back after the ignition was off. The real hooks and file, with a very small stand-in for React and pretend songs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, mock } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dirs = [];
after(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }); });
console.warn = () => {};
let writing = 0;
/** Until everything set going is done, saves to the real disk included. */
const settle = async () => { for (let quiet = 0; quiet < 6; quiet = writing ? 0 : quiet + 1) await new Promise(done => setImmediate(done)); };

let current;
const React = new Proxy({}, { get: (_, name) => (...args) => current[name](...args) });
function mount(body) {
	const slots = [];
	let at = 0, dirty = false, value, pending = [];
	const slot = make => { const i = at++; return slots[i] ??= make(); };
	const changed = (a, b) => !a || !b || a.some((item, i) => !Object.is(item, b[i]));
	const hooks = {
		useState(initial) {
			const s = slot(() => {
				const s = { value: typeof initial === "function" ? initial() : initial };
				s.set = next => { const v = typeof next === "function" ? next(s.value) : next; if (Object.is(v, s.value)) return; s.value = v; if (!dirty) { dirty = true; queueMicrotask(render); } };
				return s;
			});
			return [s.value, s.set];
		},
		useRef: initial => slot(() => ({ current: initial })),
		useCallback(fn, deps) { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.value = fn; s.deps = deps; } return s.value; },
		useEffect(fn, deps) { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.deps = deps; pending.push(() => { s.stop?.(); s.stop = fn() ?? undefined; }); } },
	};
	function render() { dirty = false; at = 0; current = hooks; value = body(); const run = pending; pending = []; run.forEach(effect => effect()); }
	render();
	return { get value() { return value; }, render, unmount() { slots.forEach(s => s.stop?.()); } };
}

const songs = (folder, ...names) => names.map(name => ({ path: `/music/${folder}/${name}.m4a`, name }));
const trip = { name: "Trip", downloadId: "trip", tracks: songs("trip", "a", "b", "c", "d") };
const other = { name: "Other", downloadId: "other", tracks: songs("other", "x", "y") };
const profiles = activeId => JSON.stringify({ activeId, profiles: ["ann", "ben"].map(id => ({ id, name: id, avatar: "", color: "" })) });

/** The app starting in a car whose data folder is `dir`. Nothing is unmounted at the end of a run: the power is simply cut. */
async function drive({ dir, playlists = [trip, other], onStart = false, driver = "ann", missing = [], spotifyTrack = null, spotifyHangs = false, disk, held }) {
	mock.timers.reset(); // The last run's timers went with the power.
	mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_800_000_000_000 });
	const store = new Map(Object.entries({ "brava-local-music-v1": JSON.stringify(playlists), "brava-profiles": profiles(driver), "brava-resume-music": String(onStart) }));
	globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key), get length() { return store.size; }, key: i => [...store.keys()][i] };
	const handlers = {}, plays = [], started = [];
	let player, lastRead;
	const blobs = new Map();
	mock.method(URL, "createObjectURL", () => { const url = `blob:${blobs.size}`; blobs.set(url, lastRead); return url; });
	mock.method(URL, "revokeObjectURL", () => {});
	globalThis.Audio = class {
		on = {}; source = ""; currentTime = 0; duration = NaN;
		constructor() { player = this; }
		get src() { return this.source; }
		set src(url) { this.source = url; this.currentTime = 0; }
		addEventListener(name, run) { (this.on[name] ??= []).push(run); }
		removeEventListener(name, run) { this.on[name] = this.on[name]?.filter(item => item !== run); }
		emit(name) { for (const run of this.on[name] ?? []) run(); }
		removeAttribute() { this.source = ""; this.duration = NaN; }
		pause() { this.running = false; }
		async play() { if (this.duration !== 200) { this.duration = 200; this.emit("durationchange"); } this.running = true; plays.push([blobs.get(this.src), this.currentTime]); }
	};
	const invoke = async (key, ...args) => structuredClone(await handlers[key]({}, ...args));
	globalThis.window = {
		addEventListener() {}, removeEventListener() {}, setInterval: (...args) => setInterval(...args), clearInterval: id => clearInterval(id),
		electronLocalMusic: {
			read: async path => { if (missing.includes(path)) throw new Error("ENOENT"); lastRead = path; await held; return new Uint8Array(1); }, tags: async () => [], art: async () => null,
			last: profile => invoke("last-music:get", profile), remember: (profile, music) => handlers["last-music:set"]({}, profile, structuredClone(music)),
		},
		...(disk ? { electronMusicDownload: { status: async () => null, library: async () => disk, folders: async () => disk.map(item => item.id), storage: async () => ({}) } } : {}),
	};
	const loaded = new Map();
	const durable = path => { const real = load(path); return { ...real, writeDurable: (...args) => { writing++; return real.writeDurable(...args).finally(() => { writing--; }); } }; };
	const load = path => {
		if (loaded.has(path)) return loaded.get(path).exports;
		const module = { exports: {} };
		loaded.set(path, module);
		const js = ts.transpileModule(fs.readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
		new Function("require", "module", "exports", js)(name => name === "react" ? React
			: name === "electron" ? { app: { getPath: () => dir }, ipcMain: { handle: (key, run) => { handlers[key] = run; }, on: (key, run) => { handlers[key] = run; } } }
			: name.endsWith("/useSpotify") ? { RESUME_KEY: "brava-resume-music" }
			: name === "./durableFile" ? durable(join(root, "src/durableFile.ts"))
			: name.startsWith(".") ? load(resolve(dirname(path), `${name}.ts`)) : require(name), module, module.exports);
		return module.exports;
	};
	load(join(root, "src/lastMusicMain.ts")).registerLastMusicIpc();
	const { useLocalMusic } = load(join(root, "src/hooks/useLocalMusic.ts"));
	const { useMusic } = load(join(root, "src/hooks/useMusic.ts"));
	const { mayResume } = load(join(root, "src/lib/spotifyResume.ts"));
	const spotify = { track: spotifyTrack, isConnected: true, pause: async () => { if (spotifyHangs) await new Promise(() => {}); spotify.track = { ...spotify.track, isPlaying: false }; }, play: async () => {}, addToQueue: async uri => { started.push(uri); } };
	const app = mount(() => { const local = useLocalMusic(50); return { local, music: useMusic(spotify, local) }; });
	await settle();
	return {
		get music() { return app.value.music; }, get local() { return app.value.local; }, get player() { return player; }, plays, started, mayResume, app,
		file: () => JSON.parse(fs.readFileSync(join(dir, "last-music.json"), "utf8")),
		async listen(to) { player.currentTime = to; player.emit("timeupdate"); mock.timers.tick(15_000); await settle(); },
		async spotify(isPlaying) { spotify.track = { id: "s", name: "S", artists: "", isPlaying, progressMs: 0, durationMs: 1 }; app.render(); await settle(); },
	};
}
const each = (name, run) => test(name, async () => {
	mock.method(performance, "now", () => 5_000);
	const dir = fs.mkdtempSync(join(os.tmpdir(), "brava-last-music-"));
	dirs.push(dir);
	try { await run(dir); } finally { mock.timers.reset(); mock.restoreAll(); }
});
/** Ann listens to the second song of Trip up to 1:30, and turns the car off. */
async function firstDrive(dir, options = {}) {
	const car = await drive({ dir, ...options });
	await car.music.playLocal(car.local.playlists[0].tracks, 1);
	await settle();
	await car.listen(90);
	return car;
}

each("the playlist, song and place come back paused, and play carries on from there", async dir => {
	const before = await firstDrive(dir);
	await before.music.cycleRepeat(); await settle();
	const car = await drive({ dir });
	assert.equal(car.music.source, "local");
	assert.equal(car.music.now.title, "b");
	assert.equal(car.music.now.playing, false);
	assert.equal(car.music.now.progressMs, 90_000);
	assert.equal(car.music.now.durationMs, 200_000);
	assert.equal(car.music.now.repeat, "context");
	assert.deepEqual(car.local.queue.map(t => t.name), ["c", "d"]);
	assert.deepEqual(car.plays, [], "nothing is loaded or heard until asked for");
	assert.ok(car.mayResume());
	await car.music.play(); await settle();
	assert.deepEqual(car.plays, [["/music/trip/b.m4a", 90]]);
	assert.equal(car.music.now.playing, true);
	await car.music.next(); await settle();
	assert.deepEqual(car.plays.at(-1), ["/music/trip/c.m4a", 0]);
});

each("with Music on start on it plays straight away, and Spotify is not resumed as well", async dir => {
	await firstDrive(dir);
	const car = await drive({ dir, onStart: true });
	assert.deepEqual(car.plays, [["/music/trip/b.m4a", 90]]);
	assert.equal(car.music.now.playing, true);
	assert.equal(car.mayResume(), false);
	// Spotify playing on a phone is followed, as it is at any other time.
	await car.spotify(true);
	assert.equal(car.music.source, "spotify");
	assert.equal(car.local.playing, false);
});

each("when Spotify was what played last, the car's own music stays away", async dir => {
	const before = await firstDrive(dir);
	await before.music.pause();
	mock.timers.tick(6_000);
	await before.spotify(true);
	assert.deepEqual(before.file(), {});
	const car = await drive({ dir, onStart: true });
	assert.equal(car.music.source, "spotify");
	assert.equal(car.local.current, null);
	assert.deepEqual(car.plays, []);
	assert.ok(car.mayResume(), "resuming Spotify is left to Spotify");
});

each("shuffle is still on, with the song that was coming up first and every other song after it", async dir => {
	const before = await firstDrive(dir);
	await before.music.toggleShuffle(); await settle();
	const next = before.local.queue[0].name;
	const car = await drive({ dir });
	assert.equal(car.music.now.shuffle, true);
	assert.equal(car.local.queue[0].name, next);
	assert.deepEqual(car.local.queue.map(t => t.name).sort(), ["a", "c", "d"]);
});

each("songs added by hand play next, in the order they were added, also when shuffle goes on", async dir => {
	const car = await firstDrive(dir);
	const names = () => car.local.queue.map(t => t.name).join("");
	assert.equal(names(), "cd");
	car.local.enqueue(other.tracks[0]); car.local.enqueue(other.tracks[1]); await settle();
	assert.equal(names(), "xycd");
	await car.music.toggleShuffle(); await settle();
	assert.equal(names().slice(0, 2), "xy");
	await car.music.next(); await settle();
	assert.equal(car.music.now.title, "x");
	car.local.playNext(trip.tracks[0]); await settle();
	car.local.enqueue(other.tracks[0]); await settle();
	assert.equal(names().slice(0, 3), "ayx");
	assert.deepEqual([...names().slice(3)].sort(), ["c", "d"]);
});

each("the car's own song does not start over a phone's Spotify found while its file was still being read", async dir => {
	await firstDrive(dir);
	let read; const held = new Promise(done => { read = done; });
	const car = await drive({ dir, onStart: true, held });
	assert.equal(car.music.source, "local");
	await car.spotify(true);
	assert.equal(car.music.source, "spotify");
	read(); await settle(); await settle();
	assert.deepEqual(car.plays, []);
	assert.equal(car.local.playing, false);
});

each("a song deleted since gives way to the next one, from its start", async dir => {
	await firstDrive(dir);
	const car = await drive({ dir, playlists: [{ ...trip, tracks: trip.tracks.filter(t => t.name !== "b") }] });
	assert.equal(car.music.now.title, "c");
	assert.equal(car.music.now.progressMs, 0);
	assert.deepEqual(car.local.queue.map(t => t.name), ["d"]);
});

each("a playlist deleted since leaves the player as on a first start, and a file that is gone is skipped", async dir => {
	await firstDrive(dir);
	const gone = await drive({ dir, playlists: [other], onStart: true });
	assert.equal(gone.music.now, null);
	assert.deepEqual(gone.plays, []);
	const car = await drive({ dir, onStart: true, missing: ["/music/trip/b.m4a"] });
	assert.equal(car.music.now.title, "c");
	assert.equal(car.music.now.playing, true);
});

each("a playlist the library lost in the power cut comes back from the disk, and so does its song", async dir => {
	await firstDrive(dir);
	const car = await drive({ dir, playlists: [], disk: [{ id: "trip", name: "Trip", state: "complete", tracks: trip.tracks }] });
	assert.equal(car.music.now.title, "b");
	assert.equal(car.music.now.progressMs, 90_000);
});

each("each driver has their own", async dir => {
	await firstDrive(dir);
	const ben = await drive({ dir, driver: "ben", onStart: true });
	assert.equal(ben.music.now, null);
	await ben.music.playLocal(ben.local.playlists[1].tracks, 0); await settle();
	assert.equal((await drive({ dir, driver: "ann" })).music.now.title, "b");
	assert.equal((await drive({ dir, driver: "ben" })).music.now.title, "x");
});

each("a damaged file is a fresh start, and what plays next is saved again", async dir => {
	for (const damaged of ["", "{\"ann\":{\"song\"", "null", "[1]", "{\"ann\":7}", "{\"ann\":{\"song\":\"/music/trip/b.m4a\",\"position\":null}}"]) {
		fs.writeFileSync(join(dir, "last-music.json"), damaged);
		const car = await drive({ dir, onStart: true });
		assert.equal(car.music.now, null, damaged);
		assert.deepEqual(car.plays, []);
	}
	await firstDrive(dir);
	assert.equal((await drive({ dir })).music.now.title, "b");
});

each("a song that had just ended is not brought back at its last second", async dir => {
	const before = await firstDrive(dir);
	await before.listen(199);
	const car = await drive({ dir });
	assert.equal(car.music.now.title, "c");
	assert.equal(car.music.now.progressMs, 0);
});

each("paused, nothing more is written; the place can be moved before it is played", async dir => {
	const before = await firstDrive(dir);
	await before.music.pause(); await settle();
	const written = fs.statSync(join(dir, "last-music.json")).mtimeMs;
	mock.timers.tick(300_000); await settle();
	assert.equal(fs.statSync(join(dir, "last-music.json")).mtimeMs, written);
	const car = await drive({ dir });
	await car.music.seek(30_000); await settle();
	assert.equal(car.music.now.progressMs, 30_000);
	await car.music.play(); await settle();
	assert.deepEqual(car.plays, [["/music/trip/b.m4a", 30]]);
});

each("a song only shown from last time does not stop a Spotify song being queued", async dir => {
	await firstDrive(dir);
	const car = await drive({ dir });
	await car.music.spotify.addToQueue("spotify:track:1");
	assert.deepEqual(car.started, ["spotify:track:1"]);
	await car.music.play(); await settle();
	await assert.rejects(car.music.spotify.addToQueue("spotify:track:1"), /playing its own music/);
});

each("Spotify that cannot be reached to pause it does not hold up the car's own music", async dir => {
	const car = await drive({ dir, spotifyTrack: { id: "s", name: "S", artists: "", isPlaying: true, progressMs: 0, durationMs: 1 }, spotifyHangs: true });
	void car.music.playLocal(car.local.playlists[0].tracks, 0);
	mock.timers.tick(2_000); await settle();
	assert.deepEqual(car.plays, [["/music/trip/a.m4a", 0]]);
});

each("previous on the song from last time starts it again, and near its start goes to the one before it", async dir => {
	await firstDrive(dir);
	const car = await drive({ dir });
	await car.music.previous(); await settle();
	assert.deepEqual(car.plays, [["/music/trip/b.m4a", 0]]);
	const again = await drive({ dir });
	await again.music.seek(1_000); await settle();
	await again.music.previous(); await settle();
	assert.deepEqual(again.plays, [["/music/trip/a.m4a", 0]]);
});
