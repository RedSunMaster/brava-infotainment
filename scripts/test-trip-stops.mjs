import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const load = async (name, rewrite = code => code) => {
	const source = await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
	const js = rewrite(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText);
	return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
};
const locate = await load("routeLocate");
const { reachedStop, stopArrivalStep, stopAtStep, moveItem } = await import(await load("tripStops", js => js.replace('"./routeLocate"', JSON.stringify(locate))));

// About 111 m per 0.001 degrees of latitude.
const stop = { coords: [172.6, -43.5], name: "Fuel" };

test("a stop is reached beside the place, or where the route pulls up for it", () => {
	assert.equal(reachedStop([172.6, -43.5002], stop, 10), true);
	// 45 m short: not yet while moving, but there once pulled up.
	assert.equal(reachedStop([172.6, -43.5004], stop, 10), false);
	assert.equal(reachedStop([172.6, -43.5004], stop, 0), true);
	assert.equal(reachedStop([172.6, -43.501], stop, 0), false);
	// A shop set back from the road: 110 m from it, but at the kerb the route ends at.
	assert.equal(reachedStop([172.6, -43.501], stop, 10, [172.6, -43.5011]), true);
	assert.equal(reachedStop([172.6, -43.501], { ...stop, building: [172.6, -43.5011] }, 10), true);
});

const steps = types => types.map(type => ({ type }));

test("arrivals are matched to stops counting back from the destination", () => {
	const route = steps(["depart", "turn", "arrive", "depart", "arrive", "depart", "arrive"]);
	assert.equal(stopArrivalStep(route, 2, 0), 2);
	assert.equal(stopArrivalStep(route, 2, 1), 4);
	assert.equal(stopAtStep(route, 2, 4), 1);
	assert.equal(stopAtStep(route, 2, 6), null);
	// The first stop has been reached but the route still holds its arrival.
	assert.equal(stopArrivalStep(route, 1, 0), 4);
	assert.equal(stopAtStep(route, 1, 2), null);
	// The offline router numbers its arrivals.
	assert.equal(stopArrivalStep(steps([1, 4, 1, 5]), 1, 0), 1);
});

test("moving a stop keeps the others in order and ignores a move off the end", () => {
	assert.deepEqual(moveItem(["a", "b", "c"], 2, 1), ["a", "c", "b"]);
	assert.deepEqual(moveItem(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
	const list = ["a", "b"];
	assert.equal(moveItem(list, 0, -1), list);
});
