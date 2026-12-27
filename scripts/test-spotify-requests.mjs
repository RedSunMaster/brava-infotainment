import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

async function load(name, copy = "") {
	const source = await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
	const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText + `\n// ${copy}`;
	return import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
}
const { BUSY, OFFLINE, UNREACHABLE, busyHoldMs, isPassing, pollInterval, readPages, refusal, renewUntilDone } = await load("spotifyRequests");

test("only problems that go away by themselves count as passing", () => {
	for (const message of [OFFLINE, refusal(429), refusal(500), refusal(503), UNREACHABLE]) assert.ok(isPassing(message), message);
	for (const message of [refusal(403), refusal(404), refusal(400), null, undefined, "Spotify session expired. Reconnect when parked."]) assert.ok(!isPassing(message), String(message));
	assert.equal(refusal(429), BUSY);
});

test("a busy answer is waited out for as long as Spotify says, or longer each time if it does not say", () => {
	assert.equal(busyHoldMs("30", 1), 30_000);
	assert.equal(busyHoldMs("0", 1), 1_000);
	assert.equal(busyHoldMs("3600", 1), 3_600_000);
	assert.deepEqual([1, 2, 3, 4, 5, 9].map(count => busyHoldMs(null, count)), [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);
	assert.equal(busyHoldMs("", 1), 5_000);
	assert.equal(busyHoldMs("soon", 2), 10_000);
});

test("Spotify is asked often only while something is happening there", () => {
	const quiet = { failures: 0, sinceCommandMs: Infinity, playing: false };
	assert.equal(pollInterval(quiet), 15_000);
	assert.equal(pollInterval({ ...quiet, playing: true }), 4_000);
	assert.equal(pollInterval({ ...quiet, sinceCommandMs: 500 }), 1_000);
	assert.equal(pollInterval({ ...quiet, sinceCommandMs: 10_000 }), 15_000);
	// Failing backs off, whatever else is going on.
	assert.deepEqual([1, 2, 3, 4, 20].map(failures => pollInterval({ failures, sinceCommandMs: 0, playing: true })), [5_000, 10_000, 20_000, 30_000, 30_000]);
});

test("a token renewal that fails in a dead spot is repeated until it works", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const answers = [null, null, "new"];
	const got = [];
	let tries = 0;
	renewUntilDone(async () => { tries++; return answers.shift(); }, () => true, token => got.push(token));
	const settle = () => new Promise(resolve => setImmediate(resolve));
	await settle();
	assert.equal(tries, 1);
	t.mock.timers.tick(5_000); await settle();
	assert.equal(tries, 2);
	t.mock.timers.tick(5_000); await settle();
	assert.equal(tries, 2, "the wait doubles");
	t.mock.timers.tick(5_000); await settle();
	assert.deepEqual([tries, got], [3, ["new"]]);
});

test("a refused renewal is not repeated, and giving up stops the retries", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const settle = () => new Promise(resolve => setImmediate(resolve));
	let refused = 0, stopped = 0;
	renewUntilDone(async () => { refused++; return null; }, () => false, assert.fail);
	const stop = renewUntilDone(async () => { stopped++; return null; }, () => true, assert.fail);
	await settle();
	stop();
	t.mock.timers.tick(600_000); await settle();
	assert.deepEqual([refused, stopped], [1, 1]);
});

test("a list is read to its end, up to the most wanted, and half a list is a failure", async () => {
	const library = Array.from({ length: 120 }, (_, i) => i);
	const page = async offset => ({ items: library.slice(offset, offset + 50), next: offset + 50 < library.length ? "next" : null });
	assert.deepEqual(await readPages(page, 200), library);
	assert.deepEqual(await readPages(page, 60), library.slice(0, 60));
	assert.deepEqual(await readPages(() => assert.fail("nothing wanted"), 0), []);
	await assert.rejects(readPages(async offset => offset ? null : page(0), 200));
	await assert.rejects(readPages(async offset => { if (offset) throw new Error("down"); return page(0); }, 200), /down/);
});

test("music is resumed only just after launch, and not once the controls have been used", async () => {
	const fresh = await load("spotifyResume", "one");
	assert.ok(fresh.mayResume(5_000));
	assert.ok(!fresh.mayResume(10 * 60_000), "the signal came back ten minutes into the drive");
	fresh.cancelResume();
	assert.ok(!fresh.mayResume(5_000));
});
