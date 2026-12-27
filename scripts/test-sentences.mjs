import assert from "node:assert/strict";
import test from "node:test";
import { sentences } from "../src/lib/sentences.ts";
import { VoiceQueue } from "../src/lib/voiceQueue.ts";
import { DEFAULT_VOICE, VOICES, VOICE_FILES, isVoice, voiceTitle } from "../src/lib/voiceFiles.ts";

test("a message is split into sentences, so the first can be spoken straight away", () => {
	assert.deepEqual(sentences("Message from Sam. Running late! Can you get milk?"), ["Message from Sam.", "Running late!", "Can you get milk?"]);
	assert.deepEqual(sentences("Line one\nLine two"), ["Line one", "Line two"]);
	assert.deepEqual(sentences("Be there at 10.30 or 2.5 km away"), ["Be there at 10.30 or 2.5 km away"]);
});
test("a long run with no full stops is broken up, and no words are lost", () => {
	const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ");
	const parts = sentences(long);
	assert.ok(parts.length > 3 && parts.every((part) => part.length <= 110));
	assert.equal(parts.join(" "), long);
	assert.equal(sentences("x".repeat(300)).join(""), "x".repeat(300));
});
test("nothing to say gives nothing to make", () => {
	for (const text of ["", "   ", "🎉🎉", "...", "?!"]) assert.deepEqual(sentences(text), []);
});
test("the unsaid part of a message can be dropped, leaving the turn that interrupted it", () => {
	const queue = new VoiceQueue();
	queue.push("message two", 1); queue.push("message three", 2); queue.push("turn left", 1);
	assert.deepEqual(queue.remove((text) => text.startsWith("message")), ["message two", "message three"]);
	assert.equal(queue.next(), "turn left");
	assert.equal(queue.next(), undefined);
});
test("every voice that can be chosen is downloaded, with a checksum", () => {
	for (const voice of VOICES) assert.ok(VOICE_FILES.some(({ path }) => path === `voice_styles/${voice}.json`), voice);
	assert.ok(VOICE_FILES.every(({ size, sha256 }) => size > 0 && /^[0-9a-f]{64}$/.test(sha256)));
	assert.equal(new Set(VOICE_FILES.map(({ path }) => path.split("/").pop())).size, VOICE_FILES.length);
	assert.ok(isVoice(DEFAULT_VOICE) && !isVoice("F9") && !isVoice(null));
	assert.equal(voiceTitle("F4"), "Female 4");
});
test("a tap on Read aloud that leads to silence always gives a reason", async () => {
	const { whySilent, readAloudStatus } = await import("../src/lib/readAloud.ts");
	for (const status of ["idle", "missing", "downloading", "loading", "ready", "failed"]) assert.ok(whySilent({ status, percent: 40 }).length > 10, status);
	assert.match(whySilent({ status: "downloading", percent: 40 }), /40%/);
	readAloudStatus.set({ text: "Hi", phase: "speaking" });
	assert.equal(readAloudStatus.get().phase, "speaking");
	readAloudStatus.set(null);
	assert.equal(readAloudStatus.get(), null);
});
