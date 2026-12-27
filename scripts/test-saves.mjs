// The files that hold months of driving (trips, the explored map, Pac-Man): what happens when a power cut damages one.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const src = join(dirname(fileURLToPath(import.meta.url)), "../src");
const made = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
// The app warns about each damaged file; that is not a problem with the test.
console.warn = () => {};

/** The app starting: every save's module loaded afresh, over the data folder `dir`. `trouble(call, path)` may throw as a failing disk does. */
function start(dir = fs.mkdtempSync(join(os.tmpdir(), "brava-saves-test-")), trouble = () => {}) {
	if (!made.includes(dir)) made.push(dir);
	const handlers = {}, calls = [];
	const promises = { ...fs.promises };
	for (const name of ["readFile", "writeFile", "rename", "unlink", "open", "copyFile", "rm"]) promises[name] = async (...args) => {
		calls.push([name, String(args[0]).slice(dir.length + 1).replaceAll("\\", "/")]);
		trouble(name, String(args[0]));
		return fs.promises[name](...args);
	};
	const stubs = {
		electron: { app: { getPath: () => dir, getVersion: () => "0" }, ipcMain: { handle: (key, run) => { handlers[key] = run; }, on: (key, run) => { handlers[key] = run; } } },
		"node:fs/promises": promises, "fs/promises": promises, pbf: {}, "@mapbox/vector-tile": {},
	};
	const loaded = new Map();
	const load = path => {
		if (loaded.has(path)) return loaded.get(path).exports;
		const module = { exports: {} };
		loaded.set(path, module);
		const compiled = ts.transpileModule(fs.readFileSync(`${path}.ts`, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2021 } }).outputText;
		new Function("require", "module", "exports", compiled)(name => stubs[name] ?? (name.startsWith(".") ? load(join(dirname(path), name)) : require(name)), module, module.exports);
		return module.exports;
	};
	load(join(src, "drivesMain")).registerDrivesIpc();
	load(join(src, "explorationMain")).registerExplorationIpc();
	load(join(src, "pacmanMain")).registerPacmanIpc();
	return { dir, calls, invoke: async (key, ...args) => handlers[key]({}, ...args) };
}
const text = (app, path) => fs.readFileSync(join(app.dir, path), "utf8");
const put = (app, path, data) => { fs.mkdirSync(dirname(join(app.dir, path)), { recursive: true }); fs.writeFileSync(join(app.dir, path), data); };
const names = (app, folder, part) => fs.readdirSync(join(app.dir, folder)).filter(name => name.includes(part));
const trips = (...starts) => JSON.stringify({ version: 1, trips: starts.map(start => ({ start })) });
const map = cells => JSON.stringify({ v: 2, cells: Array.from({ length: cells }, () => 1) });

const SAVES = [["drives", trips(1), trips(1, 2)], ["exploration", map(3), map(4)], ["pacman", '{"v":1,"score":1}', '{"v":1,"score":2}']];

for (const [kind, older, newer] of SAVES) for (const [how, damaged] of [["empty", ""], ["cut short", newer.slice(0, -4)], ["full of zeros", "\0".repeat(200)], ["nothing but null", "null"]]) {
	test(`${kind}: a file left ${how} comes back from the save before it, once, and saving carries on`, async () => {
		let app = start();
		put(app, `${kind}/p1.json`, damaged);
		put(app, `${kind}/p1.json.previous`, older);
		const first = await app.invoke(`${kind}:load`, "p1");
		assert.equal(first.status, "ok");
		assert.equal(first.recovered, true);
		assert.deepEqual(first.data, JSON.parse(older));
		assert.equal(text(app, `${kind}/p1.json`), older, "put back in its place");
		assert.equal(text(app, `${kind}/p1.json.previous`), older, "the good copy is still there");
		const kept = names(app, kind, ".damaged-");
		assert.equal(kept.length, 1);
		assert.equal(text(app, `${kind}/${kept[0]}`), damaged, "the damaged file is kept as it was");
		// Asked again (by the phone's leaderboard, say): no more copies, and the driver is still told.
		assert.equal((await app.invoke(`${kind}:load`, "p1")).recovered, true);
		assert.equal(names(app, kind, ".damaged-").length, 1);
		assert.equal(await app.invoke(`${kind}:save`, "p1", newer), true);
		assert.equal((await app.invoke(`${kind}:load`, "p1")).recovered, undefined);
		app = start(app.dir);
		const next = await app.invoke(`${kind}:load`, "p1");
		assert.deepEqual([next.status, next.recovered, next.data], ["ok", undefined, JSON.parse(newer)]);
	});
}

for (const [kind, older, newer] of SAVES) {
	test(`${kind}: with neither copy readable it starts afresh, and both are kept`, async () => {
		const app = start();
		put(app, `${kind}/p1.json`, "{");
		put(app, `${kind}/p1.json.previous`, "[1,");
		assert.deepEqual(await app.invoke(`${kind}:load`, "p1").then(({ status, damaged }) => ({ status, damaged })), { status: "missing", damaged: true });
		await app.invoke(`${kind}:save`, "p1", newer);
		assert.equal(text(app, `${kind}/p1.json`), newer);
		assert.deepEqual(names(app, kind, ".damaged-").map(name => text(app, `${kind}/${name}`)).sort(), ["[1,", "{"]);
	});

	test(`${kind}: nothing saved yet is not damage`, async () => {
		const app = start();
		const result = await app.invoke(`${kind}:load`, "p1");
		assert.deepEqual([result.status, result.damaged], ["missing", undefined]);
	});

	test(`${kind}: a file lost while it was being put back still comes back`, async () => {
		const app = start();
		put(app, `${kind}/p1.json.previous`, older);
		const result = await app.invoke(`${kind}:load`, "p1");
		assert.deepEqual([result.status, result.recovered, result.data], ["ok", true, JSON.parse(older)]);
	});

	test(`${kind}: a disk error is an error, and nothing is moved or written over`, async () => {
		for (const bad of ["p1.json", "p1.json.previous"]) {
			let broken = true;
			const app = start(undefined, (call, path) => { if (broken && call === "readFile" && path.endsWith(bad)) throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" }); });
			const main = bad === "p1.json" ? newer : "{";
			put(app, `${kind}/p1.json`, main);
			put(app, `${kind}/p1.json.previous`, older);
			assert.equal((await app.invoke(`${kind}:load`, "p1")).status, "error");
			if (bad === "p1.json") await assert.rejects(app.invoke(`${kind}:save`, "p1", older));
			assert.equal(text(app, `${kind}/p1.json`), main);
			assert.equal(text(app, `${kind}/p1.json.previous`), older);
			assert.equal(names(app, kind, "").length, 2);
			broken = false;
			assert.equal((await app.invoke(`${kind}:load`, "p1")).status, "ok", "read once the disk will");
		}
	});

	test(`${kind}: the copy of the save before is never replaced by a damaged file`, async () => {
		let app = start();
		await app.invoke(`${kind}:save`, "p1", older);
		app = start(app.dir);
		await app.invoke(`${kind}:save`, "p1", newer);
		assert.equal(text(app, `${kind}/p1.json.previous`), older);
		app = start(app.dir);
		put(app, `${kind}/p1.json`, "{\"v\":");
		await app.invoke(`${kind}:save`, "p1", newer);
		assert.equal(text(app, `${kind}/p1.json.previous`), older);
		assert.equal(text(app, `${kind}/p1.json`), newer);
		assert.equal(names(app, kind, ".damaged-").length, 1, "and the damaged one is kept, not written over");
	});

	test(`${kind}: every save is flushed before it takes the real name, the earlier copy first`, async () => {
		const app = start();
		put(app, `${kind}/p1.json`, older);
		await app.invoke(`${kind}:save`, "p1", newer);
		// writeDurable opens the file itself, to flush it; a plain writeFile is never flushed.
		assert.deepEqual(app.calls.filter(([call]) => call === "writeFile"), []);
		assert.deepEqual(app.calls.filter(([call, path]) => call === "rename" || (call === "open" && path.endsWith(".tmp"))), [["open", `${kind}/p1.json.previous.tmp`], ["rename", `${kind}/p1.json.previous.tmp`], ["open", `${kind}/p1.json.tmp`], ["rename", `${kind}/p1.json.tmp`]]);
	});

	test(`${kind}: at most three damaged copies are kept, the fullest among them`, async () => {
		const app = start();
		for (let i = 1; i <= 40; i++) put(app, `${kind}/p1.json.damaged-${1000 + i}`, i === 7 ? "{".repeat(500) : "{");
		put(app, `${kind}/p2.json.damaged-5`, "{");
		put(app, `${kind}/p1.json`, "{{");
		await app.invoke(`${kind}:load`, "p1");
		const kept = names(app, kind, "p1.json.damaged-");
		assert.equal(kept.length, 3);
		assert.ok(kept.includes("p1.json.damaged-1007"), "the one with the most driving in it");
		assert.ok(kept.some(name => text(app, `${kind}/${name}`) === "{{"), "the newest");
		assert.equal(names(app, kind, "p2.json").length, 1, "another driver's are left alone");
	});

	test(`${kind}: a deleted driver's save does not come back`, async () => {
		const app = start();
		put(app, `${kind}/p1.json`, newer);
		put(app, `${kind}/p1.json.previous`, older);
		await app.invoke(`${kind}:delete`, "p1");
		assert.equal((await app.invoke(`${kind}:load`, "p1")).status, "missing");
	});

	test(`${kind}: a save that fails says so`, async () => {
		let full = true;
		const app = start(undefined, (call, path) => { if (full && call === "open" && path.endsWith("p1.json.tmp")) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); });
		put(app, `${kind}/p1.json`, older);
		await assert.rejects(app.invoke(`${kind}:save`, "p1", newer), /ENOSPC/);
		assert.equal(text(app, `${kind}/p1.json`), older);
		full = false;
		assert.equal(await app.invoke(`${kind}:save`, "p1", newer), true, "and the next one works");
	});
}

test("the trip under way is only cleared once the history holding it is on the disk", async () => {
	let full = true;
	const app = start(undefined, (call, path) => { if (full && /open|writeFile/.test(call) && path.endsWith("p1.json.tmp")) throw new Error("ENOSPC"); });
	put(app, "drives/p1.json", trips(1));
	await app.invoke("drives:open", "p1", '{"start":2}');
	await app.invoke("drives:save", "p1", trips(1, 2)).catch(() => {});
	await app.invoke("drives:open", "p1", null).catch(() => {});
	assert.deepEqual((await app.invoke("drives:load", "p1")).open, { start: 2 });
	full = false;
	await app.invoke("drives:save", "p1", trips(1, 2));
	await app.invoke("drives:open", "p1", null);
	assert.equal((await app.invoke("drives:load", "p1")).open, undefined);
	assert.equal(names(app, "drives", ".open.").length, 0);
});

test("the next trip does not take the place of one that is not in the history yet", async () => {
	let full = false;
	const app = start(undefined, (call, path) => { if (full && call === "open" && /p1\.json/.test(path)) throw new Error("ENOSPC"); });
	const trip = start => JSON.stringify({ start, points: 3 });
	await app.invoke("drives:open", "p1", trip(1));
	full = true;
	await assert.rejects(app.invoke("drives:save", "p1", trips(1)));
	await assert.rejects(app.invoke("drives:open", "p1", trip(2)), /not saved yet/);
	assert.equal(JSON.parse(text(app, "drives/p1.open.json")).start, 1);
	await app.invoke("drives:open", "p1", trip(1));
	full = false;
	await app.invoke("drives:save", "p1", trips(1));
	await app.invoke("drives:open", "p1", trip(2));
	assert.equal(JSON.parse(text(app, "drives/p1.open.json")).start, 2);
});

test("the trip under way comes with a history brought back, and a damaged one does not stop the history loading", async () => {
	const app = start();
	put(app, "drives/p1.json", "");
	put(app, "drives/p1.json.previous", trips(1));
	put(app, "drives/p1.open.json", '{"start":2}');
	const result = await app.invoke("drives:load", "p1");
	assert.deepEqual([result.status, result.recovered, result.open], ["ok", true, { start: 2 }]);
	put(app, "drives/p1.open.json", '{"start":');
	const again = await app.invoke("drives:load", "p1");
	assert.deepEqual([again.status, again.open], ["ok", undefined]);
	assert.equal(names(app, "drives", "p1.open.json.damaged-").length, 1);
});

test("a map that loses more than half of itself keeps a copy, whether or not its size is sent with it", async () => {
	for (const count of [10, undefined]) {
		const app = start();
		put(app, "exploration/p1.json", map(100));
		await app.invoke("exploration:load", "p1");
		await app.invoke("exploration:save", "p1", map(60), false, count && 60);
		assert.equal(names(app, "exploration", "before-shrink").length, 0);
		await app.invoke("exploration:save", "p1", map(10), false, count);
		const [copy] = names(app, "exploration", "before-shrink");
		assert.equal(text(app, `exploration/${copy}`), map(60));
		// Cleared on purpose: no copy.
		await app.invoke("exploration:save", "p1", map(100), false, count && 100);
		await app.invoke("exploration:save", "p1", map(0), true, count && 0);
		assert.equal(names(app, "exploration", "before-shrink").length, 1);
	}
});

test("copies kept before a map shrank are limited too, and the fullest stays", async () => {
	const app = start();
	put(app, "exploration/p1.json", map(100));
	for (let i = 1; i <= 6; i++) put(app, `exploration/p1.json.before-shrink-${i}`, map(i === 2 ? 5000 : 30));
	await app.invoke("exploration:save", "p1", map(10), false, 10);
	const kept = names(app, "exploration", "before-shrink");
	assert.equal(kept.length, 3);
	assert.ok(kept.includes("p1.json.before-shrink-2"));
	assert.ok(kept.some(name => text(app, `exploration/${name}`) === map(100)));
});

test("with its size sent along, a map is not read again at every save", async () => {
	const app = start();
	put(app, "exploration/p1.json", map(100));
	await app.invoke("exploration:load", "p1");
	await app.invoke("exploration:save", "p1", map(101), false, 101);
	app.calls.length = 0;
	const parse = JSON.parse;
	let parsed = 0;
	JSON.parse = (...args) => { parsed++; return parse(...args); };
	try { for (let i = 102; i < 105; i++) await app.invoke("exploration:save", "p1", map(i), false, i); } finally { JSON.parse = parse; }
	assert.equal(parsed, 0);
	assert.equal(app.calls.filter(([call]) => call === "readFile").length, 0);
	assert.equal(text(app, "exploration/p1.json"), map(104));
});

test("saved roads are given without waiting for the network, even old ones", async () => {
	const app = start();
	const real = globalThis.fetch;
	const asked = [];
	globalThis.fetch = url => { asked.push(String(url)); return new Promise(() => {}); };
	try {
		put(app, "pacman-roads-z14/1_2.json", JSON.stringify({ fetchedAt: Date.now(), source: "mapbox", ways: [[1]] }));
		put(app, "pacman-roads-z14/1_3.json", JSON.stringify({ fetchedAt: 0, source: "mapbox", ways: [[2]] }));
		assert.deepEqual((await app.invoke("pacman:roads", 1, 2, "pk.0123456789", true)).ways, [[1]]);
		assert.equal(await app.invoke("pacman:roads", 1, 4, "pk.0123456789", true), null);
		assert.deepEqual(asked, []);
		assert.deepEqual((await app.invoke("pacman:roads", 1, 3, "pk.0123456789", true)).ways, [[2]]);
		await new Promise(resolve => setTimeout(resolve, 50));
		assert.equal(asked.length, 1, "a newer copy of the old one is fetched for next time");
	} finally { globalThis.fetch = real; }
});
