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
const { reachedStop, stopArrivalStep, stopAtStep, moveItem, isOnTrip, routeStillFits, withoutReached } = await import(await load("tripStops", js => js.replace('"./routeLocate"', JSON.stringify(locate))));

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

test("somewhere the trip already goes is recognised, by its door or its building", () => {
	const trip = [{ coords: [172.6, -43.5], building: [172.601, -43.5] }, { coords: [172.7, -43.5] }];
	assert.equal(isOnTrip({ coords: [172.6011, -43.5] }, trip), true);
	assert.equal(isOnTrip({ coords: [172.69, -43.6], building: [172.7, -43.5002] }, trip), true);
	assert.equal(isOnTrip({ coords: [172.61, -43.5] }, trip), false);
	assert.equal(isOnTrip({ coords: [172.6, -43.5] }, []), false);
});

test("a stop reached while its new route was worked out is left off, and a new one is kept", () => {
	const [a, b, added] = ["a", "b", "added"].map(name => ({ coords: [172, -43], name }));
	assert.deepEqual(withoutReached([a, b, added], [a, b], [b]), [b, added]);
	assert.deepEqual(withoutReached([b, a], [a, b], [a, b]), [b, a]);
});

test("a route shown a while ago still fits only on the way to its first stop, going its way", () => {
	// North for 1.1 km to a stop, then back the same way and on to the south.
	const north = Array.from({ length: 11 }, (_, i) => [172.6, -43.5 + i * 0.001]);
	const south = Array.from({ length: 20 }, (_, i) => [172.6, -43.49 - (i + 1) * 0.001]);
	const route = { coords: [...north, ...south], maneuvers: [{ type: "depart", begin_shape_index: 0 }, { type: "arrive", begin_shape_index: 10 }, { type: "depart", begin_shape_index: 10 }, { type: "arrive", begin_shape_index: 30 }] };
	const from = [172.6, -43.5];
	assert.equal(routeStillFits(route, 1, from, [172.6005, -43.5], 14, 180), true); // Hardly moved, whichever way it faces.
	assert.equal(routeStillFits(route, 1, from, [172.6, -43.495], 14, 0), true);
	assert.equal(routeStillFits(route, 1, from, [172.6, -43.495], 14, 180), false); // On it, but going back.
	assert.equal(routeStillFits(route, 1, from, [172.604, -43.495], 14, 0), false); // Another road.
	assert.equal(routeStillFits(route, 1, from, [172.6, -43.505], 14, 180), false); // On the part after the stop, never having been there.
	assert.equal(routeStillFits(route, 0, from, [172.6, -43.505], 14, 180), true);
});
