// The small file that says which offline maps are ready: lost to a power cut, it is made again from the maps themselves.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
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
const windows = process.platform === "win32";

/** The app starting over the data folder `dir`. `java` is what "java -version" says, if there is one. */
async function start(dir, java) {
	const handlers = {}, ran = [];
	const spawn = (command, args) => {
		ran.push([command, ...args]);
		const child = new EventEmitter();
		child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
		setImmediate(() => {
			if (args[0] === "-version") { if (java) child.stderr.emit("data", Buffer.from(java)); child.emit("close", java ? 0 : 1); }
			else if (args[0] === "-c") { child.stdout.emit("data", Buffer.from("/venv/valhalla/bin\n")); child.emit("close", 0); }
		});
		return child;
	};
	const ready = Promise.resolve();
	const stubs = {
		electron: { app: { getPath: () => dir, whenReady: () => ready, on() {}, isPackaged: false, getAppPath: () => dir }, protocol: { registerSchemesAsPrivileged() {}, handle() {} }, ipcMain: { handle: (key, run) => { handlers[key] = run; }, on() {} } },
		child_process: { spawn },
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
	load(join(src, "offlineMapsMain")).registerOfflineMapsIpc();
	await new Promise(resolve => setTimeout(resolve, 300));
	const { parts } = await handlers["offline-maps:status"]();
	return { ran, ready: Object.fromEntries(Object.entries(parts).map(([part, { ready }]) => [part, ready])) };
}

function folder(marker) {
	const dir = fs.mkdtempSync(join(os.tmpdir(), "brava-marker-test-"));
	made.push(dir);
	const root = join(dir, "offline-maps");
	const put = (path, data = "x") => { fs.mkdirSync(dirname(join(root, path)), { recursive: true }); fs.writeFileSync(join(root, path), data); };
	put("map/new-zealand.pmtiles"); put("search/photon.jar"); put("search/photon_data/index");
	put("routing/tiles.tar"); put(windows ? "venv/Scripts/python.exe" : "venv/bin/python");
	put("routing/valhalla.json", JSON.stringify({ mjolnir: { tile_extract: join(root, "routing", "tiles.tar") } }));
	if (marker !== undefined) put("ready.json", marker);
	return { dir, put, marker: () => JSON.parse(fs.readFileSync(join(root, "ready.json"), "utf8")) };
}
const JAVA = 'openjdk version "21.0.2" 2024-01-16';
// Nothing here may find a routing server that happens to be running on this computer.
globalThis.fetch = async () => { throw new Error("offline"); };

test("maps that are there are ready, though the file saying so came back empty or not at all", async () => {
	for (const lost of [undefined, "", "{\"map\":"]) {
		const at = folder(lost);
		const app = await start(at.dir, JAVA);
		assert.deepEqual(app.ready, { routing: true, map: true, search: true });
		assert.ok(app.ran.some(([command]) => /valhalla_service/.test(command)), "and routing is started");
		assert.equal(at.marker().search.java, "java");
		assert.equal(at.marker().routing.bin, "/venv/valhalla/bin");
	}
});

test("a part whose files are not all there is not called ready", async () => {
	const at = folder("");
	fs.rmSync(join(at.dir, "offline-maps/map"), { recursive: true });
	// The new routing was swapped in, but its settings still name the folder it was built in.
	at.put("routing/valhalla.json", JSON.stringify({ mjolnir: { tile_extract: join(at.dir, "offline-maps/routing-new/tiles.tar") } }));
	assert.deepEqual((await start(at.dir, null)).ready, { routing: false, map: false, search: false }, "no Java either");
});

test("what the file already says is kept, and nothing is looked for", async () => {
	const saved = { map: { updated: 5 }, routing: { updated: 6, bin: "/mine" }, search: { updated: 7, java: "/my/java" } };
	const at = folder(JSON.stringify(saved));
	const app = await start(at.dir, JAVA);
	assert.deepEqual(at.marker(), saved);
	assert.ok(!app.ran.some(([, first]) => first === "-version" || first === "-c"));
});
