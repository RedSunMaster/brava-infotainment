import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

// freeDriveLimit imports speedSigns; both are transpiled and the import is pointed at the compiled copy.
const compile = async name => ts.transpileModule(await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
const dataUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const signsUrl = dataUrl(await compile("speedSigns"));
const lib = await import(dataUrl((await compile("freeDriveLimit")).replace(/from "\.\/speedSigns"/g, `from "${signsUrl}"`)));
const { addTracePoint, shouldQuery, matchingUrl, limitFromMatching, currentFreeLimit, metresBetween, TRACE_MAX_POINTS } = lib;

// About 30 m of longitude per step at 45 degrees south.
const step = i => [170 + i * 0.00038, -45];

test("trace keeps spaced-out recent points only", () => {
	let trace = [];
	trace = addTracePoint(trace, step(0), 0);
	trace = addTracePoint(trace, [170.00001, -45], 1000);
	assert.equal(trace.length, 1, "a point a metre away is not kept");
	for (let i = 1; i < 30; i++) trace = addTracePoint(trace, step(i), i * 1000);
	assert.equal(trace.length, TRACE_MAX_POINTS);
	assert.deepEqual(trace.at(-1).pos, step(29));
	trace = addTracePoint(trace, step(40), 200_000);
	assert.equal(trace.length, 1, "points older than the trace age are dropped");
	assert.equal(addTracePoint(trace, [NaN, 1], 200_500), trace);
});

test("queries need enough trace, then wait for distance and time", () => {
	const trace = [0, 1, 2, 3].map(i => ({ pos: step(i), t: i * 1000 }));
	assert.equal(shouldQuery(trace.slice(0, 3), null, 5000), false);
	assert.equal(shouldQuery(trace, null, 5000), true);
	const last = { pos: step(3), t: 5000 };
	const moved = [...trace, { pos: step(9), t: 9000 }];
	assert.equal(shouldQuery(moved, last, 9000), false, "too soon after the last query");
	assert.equal(shouldQuery(moved, last, 12_000), true, "180 m on and 7 s later");
	assert.equal(shouldQuery(trace, last, 12_000), false, "not moved far enough");
	assert.equal(shouldQuery(trace, last, 60_000), true, "the last answer is about to run out");
});

test("matching URL asks for limits along the trace", () => {
	const url = matchingUrl([{ pos: [170.5, -45.1], t: 0 }, { pos: [170.6, -45.2], t: 1 }], "tok en");
	assert.match(url, /^https:\/\/api\.mapbox\.com\/matching\/v5\/mapbox\/driving\/170\.500000,-45\.100000;170\.600000,-45\.200000\?/);
	assert.match(url, /annotations=maxspeed/);
	assert.match(url, /overview=full/);
	assert.match(url, /radiuses=25;25/);
	assert.match(url, /access_token=tok%20en$/);
});

const response = (overrides = {}) => ({
	code: "Ok",
	matchings: [{ confidence: 0.8, legs: [{ annotation: { maxspeed: [{ speed: 100, unit: "km/h" }] } }, { annotation: { maxspeed: [{ speed: 100, unit: "km/h" }, { speed: 50, unit: "km/h" }] } }] }],
	tracepoints: [{ matchings_index: 0, alternatives_count: 0 }, null, { matchings_index: 0, alternatives_count: 0 }],
	...overrides,
});

test("the limit is read at the end of the match", () => {
	assert.deepEqual(limitFromMatching(response()), { kind: "limit", speed: 50, unit: "km/h" });
	const mph = response({ matchings: [{ confidence: 0.9, legs: [{ annotation: { maxspeed: [{ speed: 30, unit: "mph" }] } }] }] });
	assert.deepEqual(limitFromMatching(mph), { kind: "limit", speed: 30, unit: "mph" });
	const none = response({ matchings: [{ confidence: 0.9, legs: [{ annotation: { maxspeed: [{ none: true }] } }] }] });
	assert.deepEqual(limitFromMatching(none), { kind: "none" });
});

test("an unsure or failed match shows no limit", () => {
	assert.equal(limitFromMatching(null), null);
	assert.equal(limitFromMatching({ code: "NoMatch" }), null);
	assert.equal(limitFromMatching(response({ tracepoints: [{ matchings_index: 0 }, null] })), null, "the car's own point was thrown out");
	assert.equal(limitFromMatching(response({ tracepoints: [{ matchings_index: 0, alternatives_count: 2 }] })), null, "could be a parallel road");
	assert.equal(limitFromMatching(response({ matchings: [{ confidence: 0.1, legs: [{ annotation: { maxspeed: [{ speed: 50, unit: "km/h" }] } }] }] })), null);
	assert.equal(limitFromMatching(response({ matchings: [{ confidence: 0.9, legs: [{ annotation: { maxspeed: [{ unknown: true }] } }] }] })), null);
	assert.equal(limitFromMatching(response({ matchings: [{ confidence: 0.9, legs: [{}] }] })), null);
});

test("an answer runs out with time and distance", () => {
	const result = { limit: { kind: "limit", speed: 80, unit: "km/h" }, pos: step(0), t: 0 };
	assert.deepEqual(currentFreeLimit(result, step(5), 10_000), result.limit);
	assert.equal(currentFreeLimit(result, step(5), 50_000), null);
	assert.ok(metresBetween(step(0), step(14)) > 400);
	assert.equal(currentFreeLimit(result, step(14), 10_000), null);
	assert.equal(currentFreeLimit(null, step(0), 0), null);
});
