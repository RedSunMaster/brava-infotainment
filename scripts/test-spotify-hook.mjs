// Runs the music hooks and the library page without a screen: a very small stand-in for React, a clock moved by hand, and a pretend Spotify.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test, { mock } from "node:test";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(done => setImmediate(done)); };

/** One component: hooks keep their place in `slots`, a changed state renders again, and effects run after each render. */
function mount(body, props) {
	const slots = [];
	let at = 0, dirty = false, props_ = props, value, pending = [];
	const changed = (a, b) => !a || !b || a.length !== b.length || a.some((item, i) => !Object.is(item, b[i]));
	const slot = make => { const i = at++; return slots[i] ??= make(); };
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
		useMemo(fn, deps) { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.value = fn(); s.deps = deps; } return s.value; },
		useEffect(fn, deps) { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.deps = deps; pending.push(() => { s.stop?.(); s.stop = fn() ?? undefined; }); } },
		memo: component => component,
	};
	function render() {
		dirty = false; at = 0; current = hooks;
		value = body(props_);
		const run = pending; pending = [];
		run.forEach(effect => effect());
	}
	render();
	return { get value() { return value; }, update(next) { props_ = next; render(); }, unmount() { slots.forEach(s => s.stop?.()); } };
}
let current;
const React = new Proxy({}, { get: (_, name) => name === "__esModule" ? true : name === "default" ? React : name === "createElement" ? (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(9) }) : name === "memo" ? c => c : (...args) => current[name](...args) });

/** Loads a source file with its imports; `stubs` replace modules by the end of their name. */
function loader(stubs = {}) {
	const loaded = new Map();
	const load = relative => {
		const path = resolve(root, relative);
		if (loaded.has(path)) return loaded.get(path).exports;
		const js = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
		const module = { exports: {} };
		loaded.set(path, module);
		const localRequire = name => {
			if (name === "react") return React;
			const stub = Object.keys(stubs).find(key => name.endsWith(key));
			if (stub) return stubs[stub];
			if (name.startsWith("@mui/icons-material/")) return { __esModule: true, default: name.split("/").pop() };
			if (name === "@mui/material") return new Proxy({}, { get: (_, key) => key });
			if (name === "electron") return { ipcRenderer: { invoke: async () => ({ networks: [{ ssid: "Home", connected: true }] }) } };
			const target = resolve(dirname(path), name);
			return load([target + ".ts", target + ".tsx"].find(existsSync));
		};
		new Function("require", "module", "exports", js)(localRequire, module, module.exports);
		return module.exports;
	};
	return load;
}

const json = (body, status = 200, headers = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const song = (over = {}) => ({ item: { id: "s1", uri: "spotify:track:s1", name: "Song", artists: [{ name: "Band" }], album: { name: "Album", images: [] }, duration_ms: 200_000 }, progress_ms: 10_000, is_playing: true, device: { id: "phone", volume_percent: 60 }, shuffle_state: false, repeat_state: "off", ...over });

/** The Spotify hook, signed in, with `answer(path, method, bearer)` as Spotify's servers. */
async function signedIn(answer, { expiresInMs = 3_600_000, store = {}, sinceLaunchMs = 0 } = {}) {
	let clock = sinceLaunchMs;
	mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_800_000_000_000 });
	const kept = new Map(Object.entries({ spotify_access_token: "old", spotify_token_expiry: String(Date.now() + expiresInMs), spotify_refresh_token: "refresh", spotify_token_owner: "", ...store }));
	const calls = [], players = [];
	globalThis.localStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: key => kept.delete(key) };
	class Player { constructor(options) { this.options = options; this.on = {}; this.state = null; players.push(this); } addListener(kind, run) { this.on[kind] = run; } async getCurrentState() { return this.state; } async getVolume() { return 1; } async connect() { return true; } disconnect() { this.gone = true; } }
	globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, location: { search: "", pathname: "/" }, Spotify: { Player } };
	mock.method(performance, "now", () => clock);
	mock.method(globalThis, "fetch", async (url, init = {}) => {
		const path = String(url).replace("https://api.spotify.com/v1", "");
		const bearer = init.headers?.Authorization?.replace("Bearer ", "");
		calls.push({ path, method: init.method ?? "GET", bearer });
		return answer(path, init.method ?? "GET", bearer);
	});
	const load = loader({ "useMasterVolume": { masterVolume: { get: () => 100 } }, "lib/masterVolume": { appScale: () => 1 } });
	const { useSpotify } = load("src/hooks/useSpotify.ts");
	const hook = mount(useSpotify);
	await settle();
	return {
		hook, calls, players, load, kept,
		polls: () => calls.filter(call => call.path.startsWith("/me/player?")).length,
		/** Second by second, as the timers would run. */
		async pass(seconds) { for (let i = 0; i < seconds; i++) { clock += 1000; mock.timers.tick(1000); await settle(); } },
	};
}
const each = (name, run) => test(name, async () => { try { await run(); } finally { mock.timers.reset(); mock.restoreAll(); } });
const everythingElse = path => path === "/me" ? json({ id: "me", display_name: "Me" }) : path.startsWith("/me/tracks/contains") ? json([false]) : json({ items: [], next: null });

each("with nothing playing Spotify is asked now and then, not every second", async () => {
	const app = await signedIn(path => path.startsWith("/me/player?") ? json(null, 204) : everythingElse(path));
	assert.equal(app.polls(), 1, "asked at once on start");
	await app.pass(60);
	assert.ok(app.polls() >= 4 && app.polls() <= 6, `${app.polls()} requests in a minute`);
	app.hook.unmount();
});

each("music on another device is followed every few seconds, with its clock running on in between", async () => {
	const app = await signedIn(path => path.startsWith("/me/player?") ? json(song()) : everythingElse(path));
	const before = app.polls();
	await app.pass(2);
	assert.equal(app.polls(), before);
	assert.equal(app.hook.value.track.progressMs, 12_000);
	await app.pass(18);
	assert.ok(app.polls() - before >= 4 && app.polls() - before <= 5, `${app.polls() - before} requests in 20 s`);
	app.hook.unmount();
});

each("a failed check keeps the song on screen, says nothing, and backs off", async () => {
	let up = true;
	const app = await signedIn(path => {
		if (!up) throw new TypeError("Failed to fetch");
		return path.startsWith("/me/player?") ? json(song()) : everythingElse(path);
	});
	assert.equal(app.hook.value.track.name, "Song");
	up = false;
	const before = app.polls();
	await app.pass(60);
	assert.equal(app.hook.value.track?.name, "Song");
	assert.equal(app.hook.value.error, null);
	assert.ok(app.polls() - before <= 5, `${app.polls() - before} requests in a minute`);
	up = true;
	await app.pass(31);
	assert.equal(app.hook.value.track.progressMs < 20_000, true, "caught up again");
	app.hook.unmount();
});

each("nothing playing is still told apart from not knowing", async () => {
	let playing = true;
	const app = await signedIn(path => path.startsWith("/me/player?") ? playing ? json(song()) : json(null, 204) : everythingElse(path));
	assert.ok(app.hook.value.track);
	playing = false;
	await app.pass(6);
	assert.equal(app.hook.value.track, null);
	app.hook.unmount();
});

each("after 'busy' nothing is read until the time Spotify gave has passed", async () => {
	let busy = false;
	const app = await signedIn(path => busy ? json({}, 429, { "Retry-After": "40" }) : path.startsWith("/me/player?") ? json(song()) : everythingElse(path));
	busy = true;
	await app.pass(5);
	const after = app.calls.length;
	busy = false;
	await app.hook.value.fetchAlbums();
	await app.pass(30);
	assert.equal(app.calls.length, after, "no reads while held");
	assert.equal(app.hook.value.track.name, "Song");
	await app.pass(40);
	assert.ok(app.calls.length > after);
	app.hook.unmount();
});

each("a dropped connection shows only for what the library asked for, and goes when a request works", async () => {
	let up = true;
	const app = await signedIn(path => {
		if (!up && !path.startsWith("/me/player?")) throw new TypeError("Failed to fetch");
		return path.startsWith("/me/player?") ? json(song()) : everythingElse(path);
	});
	up = false;
	await app.hook.value.fetchPlaylists();
	await settle();
	assert.equal(app.hook.value.error, "No internet connection.");
	await app.pass(5);
	assert.equal(app.hook.value.error, null, "the next check that works takes it away");
	app.hook.unmount();
});

each("with no other request to clear it, a connection message goes after half a minute; others stay", async () => {
	let up = true, refuse = false;
	const app = await signedIn(path => {
		if (refuse) return json({}, 403);
		if (!up) throw new TypeError("Failed to fetch");
		return everythingElse(path);
	});
	// The in-app player is playing, so nothing else is asked of Spotify.
	app.players[0].state = { position: 0, duration: 3_600_000, paused: false, track_window: { current_track: { id: "e1", name: "Podcast" } } };
	await app.pass(3);
	up = false;
	await app.hook.value.fetchPlaylists(); await settle();
	assert.equal(app.hook.value.error, "No internet connection.");
	await app.pass(31);
	assert.equal(app.hook.value.error, null);
	refuse = true;
	await app.hook.value.fetchPlaylists(); await settle();
	await app.pass(60);
	assert.match(app.hook.value.error, /permission/);
	app.hook.unmount();
});

each("a token renewal that fails in a dead spot is retried, without signing out or handing out an expired token", async () => {
	let up = false;
	const app = await signedIn((path, _method, bearer) => {
		if (path.includes("accounts.spotify.com")) { if (!up) throw new TypeError("Failed to fetch"); return json({ access_token: "new", expires_in: 3600 }); }
		if (bearer === "old" && Date.now() > 1_800_000_000_000 + 180_000) return json({}, 401);
		return path.startsWith("/me/player?") ? json(song()) : everythingElse(path);
	}, { expiresInMs: 180_000 });
	const callbacks = app.hook.value.fetchAlbums;
	await app.pass(200); // The token has now run out.
	assert.ok(app.hook.value.isConnected, "still signed in");
	assert.ok(!app.players[0].gone, "the in-app player is left running");
	assert.ok(!/expired/i.test(app.hook.value.error ?? ""));
	const given = [];
	app.players[0].options.getOAuthToken(token => given.push(token));
	await settle();
	assert.deepEqual(given, [], "an expired token is not handed to the player");
	up = true;
	await app.pass(70);
	assert.deepEqual(given, ["new"]);
	assert.equal(app.kept.get("spotify_access_token"), "new");
	assert.equal(app.hook.value.fetchAlbums, callbacks, "a renewal does not change the callbacks, which would reload the open page");
	app.hook.unmount();
});

each("a refused renewal does sign out", async () => {
	const app = await signedIn(path => path.includes("accounts.spotify.com") ? json({ error: "invalid_grant" }, 400) : json({}, 401));
	await app.pass(1);
	assert.equal(app.hook.value.isConnected, false);
	assert.match(app.hook.value.error, /expired/);
	app.hook.unmount();
});

const resume = { store: { "brava-resume-music": "true" } };
const idleCar = (path, method) => path === "/me/player" && method === "GET" || path.startsWith("/me/player?") ? json(null, 204) : path === "/me/player/devices" ? json({ devices: [] }) : method === "PUT" ? json(null, 204) : everythingElse(path);
const resumed = app => app.calls.filter(call => call.path === "/me/player" && call.method === "PUT").length;
each("music on start: resumed just after launch", async () => {
	const app = await signedIn(idleCar, resume);
	app.players[0].on.ready({ device_id: "car" });
	await app.pass(5);
	assert.equal(resumed(app), 1);
	app.hook.unmount();
});
each("music on start: not when the player registers ten minutes into the drive", async () => {
	const app = await signedIn(idleCar, resume);
	await app.pass(600);
	app.players[0].on.ready({ device_id: "car" });
	await app.pass(5);
	assert.equal(resumed(app), 0);
	app.hook.unmount();
});

// ── useMusic: which player a control goes to ──
const queued = [];
const localMusic = (over = {}) => ({
	current: null, playing: false, tags: {}, queue: [], repeat: "off", playlists: [{ name: "Trip", tracks: [{ path: "/m/1.m4a", name: "Band - On car" }] }, { name: "Next", downloading: true, tracks: [{ path: "/m/2.m4a", name: "Band - Half done" }] }],
	enqueue: track => queued.push(track.path), pause: async () => {}, play: async () => {}, ...over,
});
each("a control used by hand stops the music being resumed", async () => {
	const app = await signedIn(idleCar, resume);
	const { useMusic } = app.load("src/hooks/useMusic.ts");
	const music = mount(() => useMusic(app.hook.value, localMusic()));
	await music.value.playLocal([], 0).catch(() => undefined);
	app.players[0].on.ready({ device_id: "car" });
	await app.pass(5);
	assert.equal(resumed(app), 0);
	app.hook.unmount();
});
each("Play tapped before the player is ready does not call off the music that starts by itself", async () => {
	const app = await signedIn(idleCar, resume);
	const { useMusic } = app.load("src/hooks/useMusic.ts");
	const music = mount(() => useMusic(app.hook.value, localMusic()));
	await app.pass(4);
	await assert.rejects(music.value.play(), /starting/);
	await app.pass(3);
	app.players[0].on.ready({ device_id: "car" });
	await app.pass(20);
	assert.equal(resumed(app), 1);
	app.hook.unmount();
});
test("Liked Songs is one list, whatever id an older download has", () => {
	const { sameSource } = loader()("src/lib/offlineLibrary.ts");
	assert.ok(sameSource({ kind: "liked", id: "", name: "Liked songs" }, { kind: "liked", id: "liked", name: "Liked songs" }));
	assert.ok(!sameSource({ kind: "playlist", id: "a", name: "A" }, { kind: "playlist", id: "b", name: "A" }));
});
test("adding a Spotify song while the car plays its own music uses the copy on the car, or says why not", async () => {
	const { useMusic } = loader()("src/hooks/useMusic.ts");
	const asked = [];
	const spotify = { track: null, addToQueue: async uri => { asked.push(uri); } };
	queued.length = 0;
	const local = localMusic({ current: { path: "/m/9.m4a", name: "x" }, playing: true, playList: async () => {} });
	const music = mount(() => useMusic(spotify, local));
	await music.value.spotify.addToQueue("spotify:track:1", { name: "On car", artists: "Band" });
	assert.deepEqual(asked, ["spotify:track:1"], "Spotify is the player: its own queue");
	await music.value.playLocal([], 0);
	await settle();
	assert.equal(music.value.source, "local");
	await music.value.spotify.addToQueue("spotify:track:1", { name: "On car", artists: "Band" });
	assert.deepEqual(queued, ["/m/1.m4a"]);
	await assert.rejects(music.value.spotify.addToQueue("spotify:track:2", { name: "Half done", artists: "Band" }), /playing its own music/);
	await assert.rejects(music.value.spotify.addToQueue("spotify:track:3"), /playing its own music/);
	assert.equal(asked.length, 1, "Spotify is never asked, so it cannot start and cut the car's music off");
});

// ── usePhoneMusic: the list the phone chooses from ──
test("the phone gets every playlist and album, and no short list if the first load failed", async () => {
	const puts = [], downloads = [];
	let task, working = false, requests = [];
	globalThis.localStorage = { getItem: () => "Home" };
	const bridge = { getState: async () => ({ code: "c" }), request: async (method, path, body) => {
		if (method === "PUT") puts.push(JSON.parse(body));
		return { ok: true, data: { value: { items: requests } } };
	} };
	const { usePhoneMusic } = loader({ usePhoneSync: { useEvery: (_, run) => { task = run; } }, useRemoteDestination: { remoteBridge: () => bridge }, "lib/phoneSync": { ANY_NETWORK: "*", MUSIC_NETWORK_KEY: "k" } })("src/hooks/usePhoneMusic.ts");
	const all = Array.from({ length: 60 }, (_, i) => ({ kind: "playlist", id: `p${i}`, name: `Playlist ${i}` }));
	const spotify = {
		isConnected: true, playlists: [{ id: "p1", name: "Playlist 1" }, { id: "new", name: "Made today" }], albums: [], fetchPlaylists: async () => {}, fetchAlbums: async () => {},
		fetchDownloadable: async () => { if (!working) throw new Error("No internet connection."); return all; },
		fetchCollectionTracks: async () => ({ items: [{ uri: "spotify:track:1" }], nextOffset: null }),
	};
	mount(() => usePhoneMusic(spotify, { playlists: [], download: null, downloadPlaylist: async (_name, _tracks, source) => { downloads.push(source); } }));
	await task();
	assert.deepEqual(puts, [], "the list from last time is left alone");
	working = true;
	await task();
	assert.equal(puts.length, 1);
	const ids = puts[0].items.map(item => item.id);
	assert.equal(ids.length, 62);
	assert.equal(new Set(ids).size, 62);
	assert.equal(ids[0], "liked", "Liked Songs has the same id as in the car");
	assert.ok(ids.includes("p59") && ids.includes("new"));
	// A phone with an older list still asks for Liked Songs without an id.
	requests = [{ kind: "liked", id: "", name: "Liked songs" }];
	await task();
	assert.deepEqual(downloads.map(source => source.id), ["liked"]);
});

// ── The library page ──
const names = (node, found = []) => {
	if (Array.isArray(node)) node.forEach(item => names(item, found));
	else if (node?.type) { found.push(typeof node.type === "string" ? node.type : node.type.name); names(node.children, found); for (const value of Object.values(node.props)) if (value?.type) names(value, found); }
	return found;
};
const find = (node, match) => Array.isArray(node) ? node.map(item => find(item, match)).find(Boolean) : !node?.type ? undefined : match(node) ? node : find(node.children, match);
test("stopping or setting off does not load the open library page again, and a reload keeps the list on screen", async () => {
	globalThis.localStorage = { getItem: () => null, setItem() {} };
	globalThis.window = globalThis;
	const Library = loader({ KeyboardContext: { useKeyboard: () => keyboard }, useOnline: { useOnline: () => true }, useCover: { useCover: () => "" }, "/DriveButton": { __esModule: true, default: "DriveButton" }, "/QuietNotice": { __esModule: true, default: "QuietNotice" } })("src/components/MusicLibrary.tsx").default;
	const keyboard = { showKeyboard() {}, hideKeyboard() {} };
	let loads = 0;
	const nothing = async () => {};
	const spotify = { isConnected: true, isLibraryLoading: true, error: null, track: null, queue: [], queueAdded: [], playlists: [], searchResults: [], shows: [], audiobooks: [], albums: [], fetchQueue: nothing, fetchPlaylists: nothing, search: nothing, fetchShows: nothing, fetchAudiobooks: nothing, fetchAlbums: async () => { loads++; } };
	const music = { source: "spotify", now: null, spotify };
	const local = { playlists: [], queue: [], storage: {}, tags: {}, loadTags: nothing, download: null, error: null };
	const page = mount(Library, { music, local, onBack() {}, isDriving: false });
	const press = async text => { find(page.value, node => node.type === "DriveButton" && node.children.includes(text)).props.onClick(); await settle(); };
	await press("More");
	await press("Albums");
	assert.equal(loads, 1);
	assert.ok(names(page.value).includes("CircularProgress"), "a spinner while there is nothing to show");
	for (const isDriving of [true, false, true]) { page.update({ music, local, onBack() {}, isDriving }); await settle(); }
	assert.equal(loads, 1, "moving and stopping change nothing");
	const album = { id: "a", name: "Album", imageUrl: "", artists: "Band", uri: "spotify:album:a" };
	page.update({ music: { ...music, spotify: { ...spotify, albums: [album] } }, local, onBack() {}, isDriving: true });
	assert.ok(names(page.value).includes("CollectionCard") && !names(page.value).includes("CircularProgress"), "the list stays while it loads again");
	page.unmount();
});

test("Reconnect is offered for a sign-in problem, not for a lost connection", () => {
	const Player = loader({ KeyboardContext: { useKeyboard: () => ({ hideKeyboard() {}, isVisible: false }) }, useLibraryHeight: { useLibraryHeight: () => ({ height: 0, lift: 0 }) }, "/DriveButton": { __esModule: true, default: "DriveButton" }, "/MusicLibrary": {}, "/MasterVolume": {}, "/PassengerDj": {}, "/SpotifyAccountsButton": {} })("src/components/MusicPlayer.tsx").default;
	const offered = error => {
		const page = mount(Player, { music: { spotify: { isConnected: true, error }, now: null, source: "spotify" }, local: { playlists: [] }, isDriving: false });
		return !!find(page.value, node => node.type === "DriveButton" && node.children.includes("Reconnect"));
	};
	assert.ok(offered("Spotify session expired. Reconnect when parked."));
	assert.ok(!offered("No internet connection."));
});
