const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
function load(file) {
	const filename = path.resolve(file);
	const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
	const loaded = new Module(filename, module);
	loaded.filename = filename;
	loaded.paths = module.paths;
	loaded._compile(code, filename);
	return loaded.exports;
}
const { readTags } = load("src/lib/audioTags.ts");
const { advance, upcoming, nextRepeat } = load("src/lib/localQueue.ts");
const { matchesContext, fetchAllTracks, syncDownloads } = load("src/lib/offlineLibrary.ts");
const { songKey, songsOnCar, isOnCar } = load("src/lib/localLibrary.ts");

const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const le = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const syncsafe = n => Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]);
const reader = bytes => async (position, length) => bytes.subarray(position, position + length);

(async () => {
	// MP3 with ID3v2.3 text frames (latin1 and UTF-16) and a cover.
	const frame = (id, body) => Buffer.concat([Buffer.from(id), u32(body.length), Buffer.alloc(2), body]);
	const frames = Buffer.concat([
		frame("TIT2", Buffer.concat([Buffer.from([0]), Buffer.from("Song")])),
		frame("TPE1", Buffer.concat([Buffer.from([1, 0xff, 0xfe]), Buffer.from("Band", "utf16le")])),
		frame("APIC", Buffer.concat([Buffer.from([0]), Buffer.from("image/png\0"), Buffer.from([3, 0]), Buffer.from([1, 2, 3])])),
	]);
	const mp3 = await readTags(reader(Buffer.concat([Buffer.from("ID3"), Buffer.from([3, 0, 0]), syncsafe(frames.length), frames])));
	assert.equal(mp3.title, "Song");
	assert.equal(mp3.artist, "Band");
	assert.equal(mp3.picture.mime, "image/png");
	assert.deepEqual([...mp3.picture.data], [1, 2, 3]);

	// FLAC Vorbis comments.
	const comment = text => Buffer.concat([le(Buffer.byteLength(text)), Buffer.from(text)]);
	const block = Buffer.concat([comment("vendor"), le(2), comment("TITLE=Flac song"), comment("ALBUM=Record")]);
	const flac = await readTags(reader(Buffer.concat([Buffer.from("fLaC"), Buffer.from([0x84, 0, 0, block.length]), block])));
	assert.deepEqual([flac.title, flac.album], ["Flac song", "Record"]);

	// M4A with the metadata after the audio data.
	const atom = (type, body) => Buffer.concat([u32(body.length + 8), Buffer.from(type, "latin1"), body]);
	const item = (type, text) => atom(type, atom("data", Buffer.concat([u32(1), u32(0), Buffer.from(text)])));
	const meta = atom("meta", Buffer.concat([u32(0), atom("ilst", item("©nam", "M4A song"))]));
	const m4a = await readTags(reader(Buffer.concat([atom("ftyp", Buffer.from("M4A \0\0\0\0")), atom("mdat", Buffer.alloc(64)), atom("moov", atom("udta", meta))])));
	assert.equal(m4a.title, "M4A song");
	assert.deepEqual(await readTags(reader(Buffer.from("not audio at all"))), {});

	assert.deepEqual(upcoming([1, 2, 3], 1, false), [3]);
	assert.deepEqual(upcoming([1, 2, 3], 1, true).sort(), [1, 3]);
	assert.deepEqual(advance([], [1, 2], "off", false), { track: null, queue: [] });
	assert.deepEqual(advance([], [1, 2], "all", false), { track: 1, queue: [2] });
	assert.deepEqual(advance([9], [1, 2], "all", false), { track: 9, queue: [] });
	assert.equal(nextRepeat(nextRepeat(nextRepeat("off"))), "off");

	assert.ok(matchesContext({ kind: "playlist", id: "abc", name: "" }, "spotify:playlist:abc"));
	assert.ok(!matchesContext({ kind: "album", id: "abc", name: "" }, "spotify:playlist:abc"));
	assert.ok(matchesContext({ kind: "liked", id: "liked", name: "" }, "spotify:user:x:collection"));
	const pages = [{ items: [{ uri: "spotify:track:1" }, { uri: "spotify:local:x" }], nextOffset: 10 }, { items: [{ uri: "spotify:track:2" }], nextOffset: null }];
	const all = await fetchAllTracks(async () => pages.shift(), { kind: "album", id: "a", name: "A" });
	assert.equal(all.length, 2);
	// A page Spotify refuses ("busy") is tried again at the same offset instead of failing the whole download.
	const offsets = [];
	let refusals = 2;
	const flaky = async (_kind, _id, _art, offset) => { offsets.push(offset); if (offset === 10 && refusals-- > 0) throw new Error("Could not load songs. Try again."); return offset === 0 ? { items: [{ uri: "spotify:track:1" }], nextOffset: 10 } : { items: [{ uri: "spotify:track:2" }], nextOffset: null }; };
	assert.equal((await fetchAllTracks(flaky, { kind: "playlist", id: "p", name: "P" }, "", [1, 1, 1])).length, 2);
	assert.deepEqual(offsets, [0, 10, 10, 10]);
	await assert.rejects(fetchAllTracks(async () => { throw new Error("down"); }, { kind: "playlist", id: "p", name: "P" }, "", [1, 1]), /down/);
	const { findDownload, searchLocal } = load("src/lib/localLibrary.ts");
	const song = name => ({ path: `/music/${name}.mp3`, name });
	const lists = [{ name: "Mine", tracks: [song("one"), song("two")] }, { name: "Trip", downloadId: "d", source: { kind: "playlist", id: "p", name: "Trip" }, tracks: [song("two")] }];
	assert.equal(findDownload(lists, "playlist", "p").name, "Trip");
	assert.equal(findDownload(lists, "album", "p"), undefined);
	assert.deepEqual(searchLocal(lists, { "/music/one.mp3": { artist: "The Band" } }, "band one").map(hit => hit.index), [0]);
	assert.equal(searchLocal(lists, {}, "two").length, 1);
	assert.equal(searchLocal(lists, {}, "  ").length, 0);
	// The library follows downloads on disk: songs show while downloading, a lost entry comes back, a new copy replaces the old.
	const songs = n => Array.from({ length: n }, (_, i) => ({ path: `/m/${i}.m4a`, name: String(i) }));
	const liked = { kind: "liked", id: "liked", name: "Liked Songs" };
	let sync = syncDownloads([], [{ id: "a", name: "Liked Songs", source: liked, state: "downloading", tracks: songs(50) }], true);
	assert.equal(sync.playlists[0].downloading, true);
	assert.equal(sync.playlists[0].tracks.length, 50);
	const grown = syncDownloads(sync.playlists, [{ id: "a", name: "Liked Songs", source: liked, state: "downloading", tracks: songs(100) }], true);
	assert.equal(grown.playlists[0].tracks.length, 100);
	assert.equal(syncDownloads(grown.playlists, [{ id: "a", name: "Liked Songs", source: liked, state: "downloading", tracks: songs(100) }], true).playlists, grown.playlists, "nothing changes when nothing new was saved");
	sync = syncDownloads(grown.playlists, [{ id: "a", name: "Liked Songs", source: liked, state: "complete", tracks: songs(120) }], true);
	assert.equal(sync.playlists[0].downloading, undefined);
	assert.equal(sync.playlists[0].tracks.length, 120);
	// While a new copy downloads the old one stays; when it finishes it replaces the old one.
	const withOld = [{ name: "Liked Songs", tracks: songs(120), downloadId: "a", source: liked }];
	sync = syncDownloads(withOld, [{ id: "a", name: "Liked Songs", source: liked, state: "complete", tracks: songs(120) }, { id: "b", name: "Liked Songs", source: liked, state: "downloading", tracks: songs(10) }], true);
	assert.equal(sync.playlists, withOld);
	sync = syncDownloads(withOld, [{ id: "b", name: "Liked Songs", source: liked, state: "complete", tracks: songs(130) }], false);
	assert.deepEqual(sync.playlists.map(p => p.downloadId), ["b"]);
	assert.deepEqual(sync.replaced.map(p => p.downloadId), ["a"]);
	// A download updated in place keeps its entry and name; the songs it took out are reported so they leave the queue.
	const named = [{ name: "My name", tracks: songs(3), downloadId: "a", source: liked }];
	sync = syncDownloads(named, [{ id: "a", name: "Liked Songs", source: liked, state: "complete", tracks: [songs(3)[2], { path: "/m/new.m4a", name: "new" }] }], true);
	assert.deepEqual(sync.playlists.map(p => [p.name, p.downloadId, p.tracks.length]), [["My name", "a", 2]]);
	assert.deepEqual([...sync.dropped], ["/m/0.m4a", "/m/1.m4a"]);
	assert.equal(syncDownloads(sync.playlists, [{ id: "a", name: "Liked Songs", source: liked, state: "complete", tracks: sync.playlists[0].tracks }], true).playlists, sync.playlists);
	// A finished download whose folder is gone (deleted, but the car was switched off before the library saved) is dropped.
	const twice = [{ name: "Liked Songs", tracks: songs(2), downloadId: "a", source: liked }, { name: "Liked Songs", tracks: [{ path: "/old/1.m4a", name: "1" }], downloadId: "gone", source: liked }];
	sync = syncDownloads(twice, [{ id: "a", name: "Liked Songs", source: liked, state: "complete", tracks: songs(2) }], true, new Set(["a"]));
	assert.deepEqual(sync.playlists.map(p => p.downloadId), ["a"]);
	assert.deepEqual([...sync.dropped], ["/old/1.m4a"]);
	assert.equal(syncDownloads(twice, [], true).playlists, twice, "without the folder list nothing is dropped");
	assert.equal(syncDownloads(twice, [], true, new Set(["a", "gone"])).playlists, twice, "a folder still there keeps its entry");
	// A cancelled download drops out; music imported by hand is untouched.
	const mine = { name: "Imported music", tracks: songs(2) };
	sync = syncDownloads([mine, { name: "X", tracks: songs(3), downloadId: "c", downloading: true }], [], true);
	assert.deepEqual(sync.playlists, [mine]);
	// Spotify songs are matched to downloaded files whatever characters the file name left out (as the downloader's song_key).
	assert.equal(songKey("Beyoncé - Halo (Remix)"), "beyoncehaloremix");
	const carSongs = songsOnCar([{ name: "Liked Songs", tracks: [{ path: "/m/a.m4a", name: "The Killers - Mr Brightside" }], downloadId: "a" }, { name: "Next", tracks: [{ path: "/m/b.m4a", name: "Queen - Bohemian Rhapsody" }], downloadId: "b", downloading: true }]);
	assert.ok(isOnCar(carSongs, { artists: "The Killers", name: "Mr. Brightside" }));
	assert.ok(!isOnCar(carSongs, { artists: "Queen", name: "Bohemian Rhapsody" }), "a song only in a download still running is not marked yet");
	console.log("Tags, queue and offline library passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
