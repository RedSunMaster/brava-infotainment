import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

// Run with: node scripts/test-driver-sound.mjs
// The sound settings (position, tone, voice levels) follow the driver when the profile is switched.
const nodeRequire = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const data = new Map();
globalThis.localStorage = {
	get length() { return data.size; },
	key: index => [...data.keys()][index] ?? null,
	getItem: key => data.get(key) ?? null,
	setItem: (key, value) => { data.set(key, String(value)); },
	removeItem: key => { data.delete(key); },
};
// Just enough React to mount a hook once: effects run straight away.
const react = { useEffect: run => { run(); }, useMemo: make => make(), useSyncExternalStore: (_, get) => get() };
const cache = new Map();
function load(path) {
	if (cache.has(path)) return cache.get(path).exports;
	const module = { exports: {} };
	cache.set(path, module);
	const code = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, esModuleInterop: true } }).outputText;
	new Function("require", "module", "exports", code)(name => name === "react" ? react : name.startsWith(".") ? load([".ts", ".tsx"].map(end => resolve(dirname(path), name + end)).find(existsSync)) : nodeRequire(name), module, module.exports);
	return module.exports;
}

const profiles = load(resolve(root, "src/lib/profiles.ts"));

test("switching driver brings that driver's position, tone and voice levels, without opening Settings", () => {
	const first = profiles.readProfiles(localStorage).activeId;
	const second = profiles.createProfile(localStorage, "Sam", "🙂", "#2563eb").profiles.at(-1).id;
	const sound = load(resolve(root, "src/hooks/useMasterVolume.ts"));
	// What the dock does each time it mounts, which a profile switch makes it do again.
	const mountDock = () => sound.useMasterVolume();
	mountDock();
	sound.soundPosition.setPosition(0, 0.5);
	sound.toneEq.setBand("bass", -6);
	sound.voiceLevels.set("guidance", 0.2);
	sound.voiceLevels.set("music", 0);

	profiles.switchProfile(localStorage, second);
	mountDock();
	assert.equal(sound.soundPosition.get().y, 0);
	assert.equal(sound.toneEq.get().bass, 0);
	assert.equal(sound.voiceLevels.get().guidance, 1);
	assert.equal(sound.voiceLevels.get().music, 0.3);

	// A change by the second driver keeps nothing of the first's.
	sound.toneEq.setBand("treble", 2);
	assert.deepEqual(sound.toneEq.get(), { bass: 0, mid: 0, treble: 2 });

	profiles.switchProfile(localStorage, first);
	mountDock();
	assert.equal(sound.soundPosition.get().y, 0.5);
	assert.deepEqual(sound.toneEq.get(), { bass: -6, mid: 0, treble: 0 });
	assert.equal(sound.voiceLevels.get().guidance, 0.2);
	assert.equal(sound.voiceLevels.get().music, 0);
});
