// The natural voice's player: the real queue and sentences, with a pretend voice and speakers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const lib = join(dirname(fileURLToPath(import.meta.url)), "../src/lib");
const pause = ms => new Promise(done => setTimeout(done, ms));
/** `make(text)` is the voice: the length of the sound in seconds, or null if it could not be made. */
async function voice(make) {
	const heard = [];
	globalThis.localStorage = { getItem: () => null, setItem() {} };
	globalThis.AudioContext = class {
		get currentTime() { return performance.now() / 1000; }
		async resume() {}
		createBuffer(_channels, length, rate) { return { duration: length / rate, copyToChannel() {} }; }
		createGain() { return { gain: {}, connect() {} }; }
		createBufferSource() { const source = { connect() {}, stop() {}, start() { heard.push(source.buffer.duration); setTimeout(() => source.onended?.(), source.buffer.duration * 1000); } }; return source; }
	};
	globalThis.window = Object.assign(globalThis, { electronVoice: { get: async () => ({ state: "ready" }), start: async () => true, onState: () => () => {}, download() {}, make: async text => { const seconds = await make(text); return seconds === null ? null : { samples: new Float32Array(seconds * 1000), sampleRate: 1000 }; } } });
	const loaded = {};
	const load = name => {
		if (loaded[name]) return loaded[name].exports;
		const module = loaded[name] = { exports: {} };
		new Function("require", "module", "exports", ts.transpileModule(readFileSync(join(lib, `${name}.ts`), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText)(path => load(path.slice(2)), module, module.exports);
		return module.exports;
	};
	const { naturalVoice } = load("naturalVoice");
	naturalVoice.load();
	await naturalVoice.settled(1000);
	return { naturalVoice, heard, load };
}
const TURN = ["In 200 metres,", "Turn left onto Millstream Drive."];

test("a direction is said whole or not at all, so its end cannot come after the turn", async () => {
	let slow = 400;
	const { naturalVoice, heard } = await voice(async text => { if (!text.startsWith("Turn")) return 0.02; await pause(slow); return 0.03; });
	await naturalVoice.prepare(TURN[0]);
	assert.equal(await naturalVoice.speak(TURN, { withinMs: 100 }), "late");
	assert.deepEqual(heard, [], "the system voice can still say all of it");
	await pause(400);
	slow = 0;
	assert.equal(await naturalVoice.speak(TURN, { withinMs: 100 }), "spoken");
	assert.deepEqual(heard, [0.02, 0.03]);
});

test("a direction that shares phrases with the one it interrupts is still said, and so is the same one again", async () => {
	const { naturalVoice, heard } = await voice(async () => { await pause(60); return 0.02; });
	const far = naturalVoice.speak([...TURN, "Then, turn right."], { withinMs: 2000 });
	await pause(20);
	assert.equal(await naturalVoice.speak([TURN[1], "Then, turn right."], { withinMs: 2000 }), "spoken");
	assert.equal(await far, "stopped");
	assert.equal(heard.length, 2);
	const NEXT = ["In 400 metres,", "Turn right onto Main Road."];
	const first = naturalVoice.speak(NEXT, { withinMs: 2000 });
	await pause(20);
	assert.equal(await naturalVoice.speak(NEXT, { withinMs: 2000 }), "spoken");
	assert.equal(await first, "stopped");
	assert.equal(heard.length, 4);
	assert.equal(await naturalVoice.speak(["At the roundabout,", "Take the second exit."], { withinMs: 20 }), "late");
	assert.equal(await naturalVoice.speak(["Take the second exit."], { withinMs: 2000 }), "spoken");
});

test("a direction with a part that cannot be made is not half said", async () => {
	const { naturalVoice, heard } = await voice(async text => text.startsWith("Turn") ? null : 0.02);
	assert.equal(await naturalVoice.speak(TURN, { withinMs: 1000 }), "late");
	assert.deepEqual(heard, []);
});

test("a long message starts with its first sentence, without waiting for the rest", async () => {
	const { naturalVoice, heard } = await voice(async text => { if (!text.includes("Second")) return 0.02; await pause(300); return 0.03; });
	const said = naturalVoice.speak(["This is the first sentence of the message. Second comes a good while after that one."], { withinMs: 150, asReady: true });
	await pause(150);
	assert.deepEqual(heard, [0.02]);
	assert.equal(await said, "spoken");
	assert.deepEqual(heard, [0.02, 0.03]);
});

test("the notice about missing directions says what to do about it", async () => {
	const { whyNoDirections } = (await voice(async () => 0.02)).load("readAloud");
	assert.match(whyNoDirections("system", "ready"), /Choose Natural/);
	assert.match(whyNoDirections("natural", "missing"), /Download it/);
	assert.match(whyNoDirections("natural", "downloading"), /still downloading/);
	assert.match(whyNoDirections("natural", "failed"), /Try again/);
});
