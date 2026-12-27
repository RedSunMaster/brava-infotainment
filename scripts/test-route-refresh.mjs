import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const load = async (name, imports = {}) => {
	const source = await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
	let js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
	for (const [from, url] of Object.entries(imports)) js = js.replace(JSON.stringify(from), JSON.stringify(url));
	return `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`;
};
const { isSameRoad, trafficIsOld, withLiveTraffic } = await import(await load("routeRefresh", { "./fasterRoute": await load("fasterRoute"), "./routeLocate": await load("routeLocate") }));
const { detourLabel, remainingTrip } = await import(await load("tripMetrics"));
const { LatestRequest } = await import(await load("latestRequest"));

// About 81 m a point, going east.
const road = (from, to, lat = -43.5) => Array.from({ length: to - from + 1 }, (_, i) => [172.5 + (from + i) * 0.001, lat]);

test("a fresh route is the same road only if it runs all along what is left", () => {
	const ahead = road(20, 100);
	assert.equal(isSameRoad([[172.52, -43.50004], ...road(21, 100)], ahead), true);
	assert.equal(isSameRoad([...road(20, 50), ...road(50, 80, -43.505), ...road(80, 100)], ahead), false, "another street for a while");
	assert.equal(isSameRoad([...road(20, 60), ...road(30, 60).reverse(), ...road(30, 100)], ahead), false, "a loop back over itself");
	assert.equal(isSameRoad(road(20, 70), ahead), false, "stops short");
	assert.equal(isSameRoad([], ahead), false);
});

test("live traffic goes onto the line being driven, matched from the destination end", () => {
	const current = {
		coords: road(0, 100), offline: undefined,
		maneuvers: [{ type: "depart", begin_shape_index: 0, time: 100, length: 4 }, { type: "turn", begin_shape_index: 50, time: 100, length: 4 }, { type: "arrive", begin_shape_index: 100, time: 0, length: 0 }],
		congestion: Array(100).fill("low"), speedLimits: Array(100).fill({ speed: 50 }), incidents: [], closures: [],
	};
	const fresh = {
		coords: road(30, 100),
		maneuvers: [{ type: "depart", begin_shape_index: 0, time: 80, length: 1.6 }, { type: "turn", begin_shape_index: 20, time: 300, length: 4 }, { type: "arrive", begin_shape_index: 70, time: 0, length: 0 }],
		congestion: Array.from({ length: 70 }, (_, i) => i === 40 ? "heavy" : "low"), speedLimits: Array(70).fill({ speed: 80 }),
		incidents: [{ id: "a", description: "Crash", index: 25, end: 27 }], closures: [{ start: 60, end: 64 }], trafficDelaySeconds: 240,
	};
	const live = withLiveTraffic(current, fresh);
	assert.equal(live.coords, current.coords);
	assert.deepEqual(live.maneuvers.map(step => step.begin_shape_index), [0, 50, 100]);
	// Twenty of the first fifty points are left, and take 80 s: 200 s for all of it at that pace.
	assert.deepEqual(live.maneuvers.map(step => Math.round(step.time)), [200, 300, 0]);
	assert.equal(live.congestion.indexOf("heavy"), 70);
	assert.deepEqual([live.speedLimits[29].speed, live.speedLimits[30].speed], [50, 80]);
	assert.deepEqual(live.incidents[0], { id: "a", description: "Crash", index: 55, end: 57 });
	assert.deepEqual(live.closures, [{ start: 90, end: 94 }]);
	assert.equal(live.trafficDelaySeconds, 240);
});

test("traffic is out of date once two checks have gone by without any", () => {
	assert.equal(trafficIsOld(0, 2 * 60_000), false);
	assert.equal(trafficIsOld(0, 4 * 60_000), true);
});

test("a detour is counted from where the car is, not from the start of the step it is on", () => {
	// 5 km left of a 60 km, 40-minute step, and a stop that costs ten minutes.
	const left = remainingTrip([{ length: 60, time: 2400 }, { length: 0, time: 0 }], 0, 5000, 200);
	assert.equal(detourLabel([{ length: 9, time: 800 }], left), "+10 min detour");
	assert.equal(detourLabel([{ length: 5.1, time: 210 }], left), "No detour");
	assert.equal(detourLabel([{ length: 7, time: 190 }], left), "+2.0 km");
});

test("only the newest request counts, and busy lasts exactly as long as it is running", () => {
	const busy = [];
	const requests = new LatestRequest(value => busy.push(value));
	const first = requests.start(), second = requests.start();
	first.done();
	assert.deepEqual([first.current(), second.current(), requests.busy], [false, true, true]);
	second.done();
	assert.deepEqual([second.current(), requests.busy], [true, false]);
	const third = requests.start();
	requests.cancel();
	assert.deepEqual([third.current(), requests.busy], [false, false]);
	requests.start(true);
	assert.equal(busy.at(-1), false, "a quiet one is not shown");
});
