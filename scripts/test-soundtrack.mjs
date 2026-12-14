// Matching songs to roads: node --test scripts/test-soundtrack.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

/** A source file compiled to a data: URL, with its imports of other files in `links` pointed at their URLs. */
async function compile(name, links = {}) {
	const source = await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
	let compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
	for (const [from, url] of Object.entries(links)) compiled = compiled.replaceAll(`"./${from}"`, JSON.stringify(url));
	return `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
}
const { notePlay, passTimes, songsAt } = await import(await compile("soundtrack", { exploration: await compile("exploration") }));

const song = (title) => ({ uri: `spotify:track:${title}`, title, artists: "A" });
// East along a street: a point every 100 s, about 160 m apart, starting at 172.600.
const track = [172.600, -43.53, 0, 172.602, -43.53, 100, 172.604, -43.53, 200];
const START = 1_000_000;

test("a song carrying on is one play; a change or a long gap is a new one", () => {
	let log = notePlay([], 0, song("one")).plays;
	const again = notePlay(log, 5000, song("one"));
	assert.equal(again.added, false);
	assert.equal(again.plays[0].end, 5000);
	assert.equal(notePlay(again.plays, 10_000, song("two")).plays.length, 2);
	assert.equal(notePlay(again.plays, 100_000, song("one")).added, true);
});
test("a spot between track points is found, with its time worked out", () => {
	assert.deepEqual(passTimes(track, START, [172.601, -43.53]).map(Math.round), [START + 50_000]);
	assert.deepEqual(passTimes(track, START, [172.601, -43.54]), []);
});
test("songs heard at a spot are counted once per pass, most often first", () => {
	const plays = [
		{ t: START, end: START + 90_000, ...song("one") },
		{ t: START + 10_000_000, end: START + 10_090_000, ...song("one") },
		{ t: START + 20_000_000, end: START + 20_090_000, ...song("two") },
	];
	const trips = [START, START + 10_000_000, START + 20_000_000].map((start) => ({ start, track }));
	const heard = songsAt(plays, trips, [172.601, -43.53]);
	assert.deepEqual(heard.map((item) => [item.title, item.times]), [["one", 2], ["two", 1]]);
});
