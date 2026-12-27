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
const explorationUrl = await compile("exploration");
const { Explorer, toCellSpace, cellKey, REVEAL_RADIUS_M, metersPerCell } = await import(explorationUrl);
const { roadNetwork, encodeRoads, decodeRoads, heatLines, heatmapBounds, heatScale } = await import(await compile("heatmapLayer", { exploration: explorationUrl }));
const { outlineFromNominatim, contains, cellsInside, SuburbTally, FULLY_EXPLORED } = await import(await compile("suburbs", { exploration: explorationUrl }));
const { newMilestones } = await import(await compile("milestones"));

const ORIGIN = [172.60685, -43.45389];
const M_LAT = 1 / 111_195;
const M_LNG = 1 / (111_195 * Math.cos((ORIGIN[1] * Math.PI) / 180));
/** A point east/north of the origin, in metres. */
const at = (east, north) => [ORIGIN[0] + east * M_LNG, ORIGIN[1] + north * M_LAT];
const seen = (explorer, pos) => { const [x, y] = toCellSpace(pos); return explorer.cells.has(cellKey(Math.floor(x), Math.floor(y))); };

/** Drives a path of [east, north] corners, one fix every `step` metres. */
function drive(explorer, corners, step = 20, start = 0) {
	let time = start;
	const results = [];
	for (let i = 1; i < corners.length; i++) {
		const [ax, ay] = corners[i - 1], [bx, by] = corners[i];
		const length = Math.hypot(bx - ax, by - ay);
		for (let d = i === 1 ? 0 : step; d <= length; d += step) {
			time += 1000;
			results.push(explorer.addFix(at(ax + ((bx - ax) * d) / length, ay + ((by - ay) * d) / length), time));
		}
	}
	return results;
}

test("a straight drive uncovers line of sight either side, and nothing further", () => {
	const explorer = new Explorer();
	drive(explorer, [[0, 0], [1000, 0]]);
	assert.ok(seen(explorer, at(500, 0)));
	assert.ok(seen(explorer, at(500, REVEAL_RADIUS_M - 30)));
	assert.ok(seen(explorer, at(500, -(REVEAL_RADIUS_M - 30))));
	assert.ok(!seen(explorer, at(500, REVEAL_RADIUS_M + 60)));
	assert.ok(!seen(explorer, at(1300, 0)));
	assert.ok(Math.abs(explorer.distanceM - 1000) < 5);
	// About 1 km × 100 m, give or take the rounded ends and cell edges.
	assert.ok(explorer.areaM2 > 70_000 && explorer.areaM2 < 170_000, String(explorer.areaM2));
});

test("driving round a park uncovers its middle", () => {
	const explorer = new Explorer();
	// A 700 m square: its centre is 350 m from every side, well beyond line of sight.
	const results = drive(explorer, [[0, 0], [700, 0], [700, 700], [0, 700], [0, 0], [100, 0]]);
	const loop = results.find(item => item.loop)?.loop;
	assert.ok(loop, "the loop closed");
	assert.ok(loop.areaM2 > 400_000 && loop.areaM2 < 520_000, String(loop.areaM2));
	assert.ok(seen(explorer, at(350, 350)));
});

test("passing the starting point between GPS fixes on the opposite carriageway closes the park", () => {
	const explorer = new Explorer();
	const corners = [[0, 0], [900, 0], [900, 800], [-20, 800], [-20, 150], [-20, -120]];
	corners.forEach(([x, y], i) => explorer.addFix(at(x, y), i * 20_000));
	assert.ok(seen(explorer, at(450, 400)));
});

test("the middle stays fogged until the loop is closed", () => {
	const explorer = new Explorer();
	drive(explorer, [[0, 0], [700, 0], [700, 700], [0, 700], [0, 200]]);
	assert.ok(!seen(explorer, at(350, 350)));
});

test("a large park circuit fills even after a previous drive closed a loop", () => {
	const explorer = new Explorer();
	drive(explorer, [[0, 0], [1400, 0], [1400, 1400], [0, 1400], [0, 0]]);
	// After a GPS gap, distance along the new drive starts at zero.
	drive(explorer, [[3000, 0], [4300, 0], [4300, 1000], [3000, 1000], [3000, 0]], 20, 600_000);
	assert.ok(seen(explorer, at(3650, 500)));
	assert.ok(!seen(explorer, at(4500, 500)));
});

test("a loop bigger than two square kilometres does not fill", () => {
	const explorer = new Explorer();
	const results = drive(explorer, [[0, 0], [1500, 0], [1500, 1500], [0, 1500], [0, 0], [100, 0]]);
	assert.ok(!results.some(item => item.loop));
	assert.ok(!seen(explorer, at(750, 750)));
});

test("driving back the way you came is not a loop", () => {
	const explorer = new Explorer();
	const results = drive(explorer, [[0, 0], [800, 0], [0, 0]]);
	assert.ok(!results.some(item => item.loop));
});

test("a crossing closes a loop too (a figure of eight)", () => {
	const explorer = new Explorer();
	const results = drive(explorer, [[0, 0], [1000, 1000], [1000, 0], [0, 1000]]);
	assert.ok(results.some(item => item.loop), "crossing the earlier line closes the loop");
	assert.ok(seen(explorer, at(790, 500)));
});

test("a GPS gap does not join the two ends", () => {
	const explorer = new Explorer();
	explorer.addFix(at(0, 0), 0);
	explorer.addFix(at(1500, 0), 300_000);
	assert.ok(!seen(explorer, at(750, 0)));
	assert.equal(explorer.distanceM, 0);
});

test("one stray fix far away uncovers nothing and adds no distance", () => {
	const clean = new Explorer(), stray = new Explorer();
	drive(clean, [[0, 0], [1000, 0]]);
	drive(stray, [[0, 0], [500, 0]]);
	// For one second the receiver says the car is 1.5 km away (and 5 km, further than two fixes are ever joined).
	assert.deepEqual(stray.addFix(at(500, 1500), 27_000).added, []);
	assert.deepEqual(stray.addFix(at(520, 0), 28_000).added.length > 0, true);
	assert.deepEqual(stray.addFix(at(5500, 0), 29_000).added, []);
	drive(stray, [[540, 0], [1000, 0]], 20, 30_000);
	assert.deepEqual([...stray.cells].sort(), [...clean.cells].sort());
	assert.equal(stray.heatTotal, clean.heatTotal);
	assert.ok(Math.abs(stray.distanceM - clean.distanceM) < 1, `${stray.distanceM}`);
});

test("a jump the next fix agrees with starts a new line there, not joined to the old one", () => {
	const explorer = new Explorer();
	drive(explorer, [[0, 0], [200, 0]]);
	drive(explorer, [[200, 1500], [600, 1500]], 20, 20_000);
	assert.ok(seen(explorer, at(400, 1500)), "the road at the new place counts");
	assert.ok(!seen(explorer, at(200, 750)), "the way there does not");
	assert.ok(explorer.distanceM < 620, `${explorer.distanceM}`);
});

test("fixes that arrive in a bunch after a busy moment are still one road", () => {
	const explorer = new Explorer();
	let time = 0;
	for (let i = 0; i <= 50; i++) { time += i % 5 ? 1 : 5000; explorer.addFix(at(i * 20, 0), time); }
	assert.ok(Math.abs(explorer.distanceM - 1000) < 5, `${explorer.distanceM}`);
	assert.ok(seen(explorer, at(500, 0)));
});

test("standing still adds nothing", () => {
	const explorer = new Explorer();
	explorer.addFix(at(0, 0), 0);
	const before = explorer.cells.size;
	for (let i = 1; i < 30; i++) assert.equal(explorer.addFix(at(Math.sin(i) * 3, Math.cos(i) * 3), i * 1000).added.length, 0);
	assert.equal(explorer.cells.size, before);
	assert.equal(explorer.distanceM, 0);
});

test("new road distance counts only roads not seen before", () => {
	const explorer = new Explorer();
	drive(explorer, [[0, 0], [1000, 0]]);
	explorer.endDrive();
	drive(explorer, [[0, 0], [1000, 0]], 20, 1_000_000);
	assert.ok(Math.abs(explorer.distanceM - 2000) < 10);
	assert.ok(Math.abs(explorer.newDistanceM - 1000) < 60, String(explorer.newDistanceM));
});

test("saving and loading keeps every cell, the stats and the places", () => {
	const explorer = new Explorer();
	drive(explorer, [[0, 0], [700, 0], [700, 700], [0, 700], [0, 0], [100, 0]]);
	explorer.discover({ id: "locality.1", name: "Riccarton", kind: "locality", coords: at(0, 0), at: 5 });
	assert.equal(explorer.discover({ id: "locality.1", name: "Riccarton", kind: "locality", coords: at(0, 0), at: 6 }), false);
	const copy = Explorer.fromJSON(JSON.parse(JSON.stringify(explorer.toJSON())));
	assert.equal(copy.cells.size, explorer.cells.size);
	for (const key of explorer.cells) assert.ok(copy.cells.has(key));
	assert.ok(Math.abs(copy.areaM2 - explorer.areaM2) < 1);
	assert.equal(copy.distanceM, explorer.distanceM);
	assert.equal(copy.places.length, 1);
});

test("maps saved with the old, coarser cells load with each cell split into four", () => {
	const old = 2 ** 19;
	const key = 300_000 * old + 400_000;
	const explorer = Explorer.fromJSON({ v: 1, cells: [key], distanceM: 5, newDistanceM: 2, places: [], startedAt: 1 });
	assert.equal(explorer.cells.size, 4);
	for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) assert.ok(explorer.cells.has((600_000 + dx) * 2 ** 20 + 800_000 + dy));
	assert.equal(explorer.distanceM, 5);
});

test("one fix uncovers a round patch, not a blocky one", () => {
	const explorer = new Explorer();
	explorer.addFix(at(0, 0), 0);
	// About π × 50² of ground, in 28 m cells: around ten of them.
	assert.ok(explorer.cells.size > 6, String(explorer.cells.size));
	// Line of sight reaches round evenly: seen 30 m away in every direction (diagonals too), and not at 100 m.
	for (let angle = 0; angle < 360; angle += 45) {
		const r = (angle * Math.PI) / 180;
		assert.ok(seen(explorer, at(30 * Math.cos(r), 30 * Math.sin(r))), `30 m at ${angle}°`);
		assert.ok(!seen(explorer, at(100 * Math.cos(r), 100 * Math.sin(r))), `100 m at ${angle}°`);
	}
});

test("damaged saves load as a fresh map", () => {
	assert.equal(Explorer.fromJSON(null).cells.size, 0);
	assert.equal(Explorer.fromJSON({ v: 99, cells: [1, 2] }).cells.size, 0);
	assert.equal(Explorer.fromJSON({ v: 1, cells: ["x"] }).cells.size, 0);
});

test("share around home grows as you explore", () => {
	const explorer = new Explorer();
	assert.equal(explorer.shareAround(at(0, 0), 1000), 0);
	drive(explorer, [[-1000, 0], [1000, 0]]);
	const share = explorer.shareAround(at(0, 0), 1000);
	assert.ok(share > 0.03 && share < 0.12, String(share));
	assert.ok(metersPerCell(ORIGIN[1]) > 25 && metersPerCell(ORIGIN[1]) < 32);
});

test("only maps this version understands count as readable (anything else is never saved over)", () => {
	assert.equal(Explorer.canRead({ v: 2, cells: [] }), true);
	assert.equal(Explorer.canRead({ v: 1, cells: [] }), true);
	assert.equal(Explorer.canRead({ v: 99 }), false);
	assert.equal(Explorer.canRead(null), false);
	assert.equal(Explorer.canRead("garbage"), false);
});

test("ground explored while the saved map could not be read is added to it once it loads", () => {
	const saved = new Explorer();
	drive(saved, [[0, 0], [500, 0]]);
	saved.discover({ id: "locality.1", name: "Riccarton", kind: "locality", coords: at(0, 0), at: 5 });
	const meanwhile = new Explorer();
	drive(meanwhile, [[0, 400], [500, 400]]);
	meanwhile.discover({ id: "locality.2", name: "Fendalton", kind: "locality", coords: at(0, 400), at: 6 });
	const before = saved.cells.size;
	saved.merge(meanwhile);
	assert.ok(saved.cells.size > before);
	assert.ok(seen(saved, at(250, 0)) && seen(saved, at(250, 400)));
	assert.ok(Math.abs(saved.distanceM - 1000) < 10);
	assert.deepEqual(saved.places.map(p => p.name), ["Riccarton", "Fendalton"]);
});

/** A square suburb `side` metres across with its south-west corner at the origin, as Nominatim returns it. */
function squareSuburb(side, extra = {}) {
	const ring = [at(0, 0), at(side, 0), at(side, side), at(0, side), at(0, 0)];
	return { osm_type: "relation", osm_id: 1, name: "Testville", addresstype: "suburb", geojson: { type: "Polygon", coordinates: [ring] }, ...extra };
}

test("a suburb outline is read from a lookup, and cities or point-only results are not", () => {
	const outline = outlineFromNominatim(squareSuburb(1000));
	assert.equal(outline.id, "relation:1");
	assert.ok(contains(outline, at(500, 500)) && !contains(outline, at(1500, 500)));
	assert.equal(outlineFromNominatim(squareSuburb(1000, { addresstype: "city" })), null);
	assert.equal(outlineFromNominatim({ ...squareSuburb(1000), geojson: { type: "Point", coordinates: at(0, 0) } }), null);
	// Far bigger than any suburb.
	assert.equal(outlineFromNominatim(squareSuburb(8000)), null);
});

test("a suburb's cells cover its area, and holes are left out", () => {
	const outline = outlineFromNominatim(squareSuburb(1000));
	const cells = cellsInside(outline);
	const expected = 1e6 / metersPerCell(ORIGIN[1]) ** 2;
	assert.ok(Math.abs(cells.length - expected) / expected < 0.03, `${cells.length} vs ${expected}`);
	const hole = [at(250, 250), at(750, 250), at(750, 750), at(250, 750), at(250, 250)];
	const holed = outlineFromNominatim({ ...squareSuburb(1000), geojson: { type: "Polygon", coordinates: [squareSuburb(1000).geojson.coordinates[0], hole] } });
	const ratio = cellsInside(holed).length / cells.length;
	assert.ok(Math.abs(ratio - 0.75) < 0.03, String(ratio));
});

test("driving through a suburb raises its progress, and 90% of it counts as all", () => {
	const outline = outlineFromNominatim(squareSuburb(1000));
	const cells = new Set(cellsInside(outline));
	const explorer = new Explorer();
	const share = explored => new SuburbTally(explored).share(outline.id, cells);
	assert.equal(share(explorer.cells), 0);
	drive(explorer, [[0, 500], [1000, 500]]);
	const one = share(explorer.cells);
	// One road across: about 100 m of the 1000 m, scaled up by FULLY_EXPLORED.
	assert.ok(one > 0.09 && one < 0.16, String(one));
	const seen = new Set([...cells].slice(0, Math.ceil(cells.size * FULLY_EXPLORED)));
	assert.equal(share(seen), 1);
});

test("suburb progress is kept up with new cells alone, and matches counting everything again", () => {
	const explorer = new Explorer();
	const east = [at(1000, 0), at(2000, 0), at(2000, 1000), at(1000, 1000), at(1000, 0)];
	const suburbs = [["west", squareSuburb(1000)], ["east", squareSuburb(1000, { geojson: { type: "Polygon", coordinates: [east] } })]].map(([id, data]) => [id, new Set(cellsInside(outlineFromNominatim(data)))]);
	drive(explorer, [[0, 100], [900, 100]]);
	let looks = 0;
	const counting = { has: key => { looks++; return explorer.cells.has(key); } };
	const tally = new SuburbTally(counting);
	for (const [id, cells] of suburbs) tally.share(id, cells);
	const first = looks;
	assert.ok(first > 1000);
	// On through both suburbs, and round a loop that fills a block.
	for (const result of drive(explorer, [[900, 100], [1700, 100], [1700, 800], [1100, 800], [1100, 50]], 20, 1_000_000)) tally.add(result.added);
	for (const [id, cells] of suburbs) {
		assert.equal(tally.share(id, cells), new SuburbTally(explorer.cells).share(id, cells), id);
		assert.ok(tally.share(id, cells) > 0.05, id);
	}
	assert.equal(looks, first, "no suburb is counted cell by cell a second time");
});

test("milestones are reached once, and only the biggest new one of a kind is announced", () => {
	const state = { areaKm2: 6, newRoadsKm: 12, places: 5, suburbs: [{ id: "a", name: "Northwood", share: 0.6 }] };
	const first = newMilestones(state, new Set());
	assert.deepEqual(first.all.map(m => m.id), ["area:1", "area:2", "area:5", "roads:10", "places:5", "suburb:a:25", "suburb:a:50"]);
	assert.deepEqual(first.announce.map(m => m.title), ["5 km² explored", "10 km of new roads", "5 places discovered", "Half of Northwood explored"]);
	const achieved = new Set(first.all.map(m => m.id));
	assert.equal(newMilestones(state, achieved).all.length, 0);
	const done = newMilestones({ ...state, suburbs: [{ id: "a", name: "Northwood", share: 1 }] }, achieved);
	assert.deepEqual(done.announce.map(m => m.title), ["First suburb fully explored", "Northwood fully explored"]);
});

test("milestones and suburbs are saved, and a map from before them is marked for quiet catch-up", () => {
	const explorer = new Explorer();
	explorer.reach([{ id: "area:1", title: "1 km² explored", kind: "area", at: 5 }]);
	explorer.visitSuburb({ id: "relation:1", name: "Testville", at: 6 });
	assert.equal(explorer.visitSuburb({ id: "relation:1", name: "Testville", at: 7 }), false);
	const loaded = Explorer.fromJSON(JSON.parse(JSON.stringify(explorer.toJSON())));
	assert.deepEqual(loaded.milestones.map(m => m.id), ["area:1"]);
	assert.deepEqual(loaded.suburbs.map(s => s.name), ["Testville"]);
	assert.equal(loaded.milestonesKnown, true);
	const old = explorer.toJSON();
	delete old.milestones;
	assert.equal(Explorer.fromJSON(old).milestonesKnown, false);
	assert.deepEqual(explorer.reach([{ id: "area:1", title: "", kind: "area", at: 9 }, { id: "area:2", title: "", kind: "area", at: 9 }]).map(m => m.id), ["area:2"]);
});

test("travel heat counts passes along driven roads, resists traffic creep, and round-trips through JSON", () => {
	const explorer = new Explorer();
	drive(explorer, [[0, 0], [500, 0]], 20, 0);
	const [midX, midY] = toCellSpace(at(250, 0));
	const midKey = cellKey(Math.floor(midX), Math.floor(midY));
	assert.equal(explorer.heat.get(midKey), 1);

	// Creeping back and forth within the cooldown window does not inflate the cell's heat.
	const [endX, endY] = toCellSpace(at(500, 0));
	const endKey = cellKey(Math.floor(endX), Math.floor(endY));
	assert.equal(explorer.heat.get(endKey), 1);
	for (let i = 1; i <= 4; i++) explorer.addFix(at(i % 2 ? 490 : 500, 0), 50_000 + i * 1000);
	assert.equal(explorer.heat.get(endKey), 1);

	// Driving the same road again on a second drive increments heat to 2.
	explorer.endDrive();
	drive(explorer, [[0, 0], [500, 0]], 20, 1_000_000);
	assert.equal(explorer.heat.get(midKey), 2);

	// Off-road cells inside the 50 m reveal radius are explored, but carry no road heat.
	const [offX, offY] = toCellSpace(at(250, 40));
	const offKey = cellKey(Math.floor(offX), Math.floor(offY));
	assert.ok(explorer.cells.has(offKey));
	assert.equal(explorer.heat.has(offKey), false);

	// Round-trip through JSON and merge preserves counts.
	const copy = Explorer.fromJSON(JSON.parse(JSON.stringify(explorer.toJSON())));
	assert.equal(copy.heat.get(midKey), 2);
	assert.equal(copy.heatTotal, explorer.heatTotal);
	const merged = new Explorer();
	merged.merge(copy);
	merged.merge(explorer);
	assert.equal(merged.heat.get(midKey), 4);
	merged.reset();
	assert.equal(merged.heat.size, 0);
	assert.equal(merged.heatTotal, 0);
});

test("saved trips still count after heat has been recorded live, and cleared maps stay cleared", () => {
	const explorer = new Explorer();
	drive(explorer, [[0, 0], [400, 0]]);
	const [x, y] = toCellSpace(at(200, 0));
	const key = cellKey(Math.floor(x), Math.floor(y));
	const trip = { start: 1000, track: [...at(0, 0), 0, ...at(200, 0), 10, ...at(400, 0), 20] };
	assert.equal(explorer.heat.get(key), 1);
	// Four saved trips, one of them the drive just counted live: four passes, not five.
	explorer.seedHeatFromTracks([trip, trip, trip, trip]);
	assert.equal(explorer.heat.get(key), 4);
	// Older tracks being dropped later does not lower the count.
	explorer.seedHeatFromTracks([trip]);
	assert.equal(explorer.heat.get(key), 4);

	explorer.reset();
	const copy = Explorer.fromJSON(JSON.parse(JSON.stringify(explorer.toJSON())));
	assert.equal(copy.seedHeatFromTracks([trip]), false);
	assert.equal(copy.heat.size, 0);
});

test("seedHeatFromTracks backfills existing trip tracks once", () => {
	const explorer = new Explorer();
	const trip = { start: 1000, track: [...at(0, 0), 0, ...at(200, 0), 10, ...at(400, 0), 20] };
	const side = { start: 1000, track: [...at(0, 200), 0, ...at(200, 200), 10] };
	assert.equal(explorer.seedHeatFromTracks([trip, trip, trip, side]), true);
	// Running it again counts nothing twice.
	assert.equal(explorer.seedHeatFromTracks([trip, trip, trip, side]), false);

	const [hotX, hotY] = toCellSpace(at(200, 0));
	const [coolX, coolY] = toCellSpace(at(100, 200));
	assert.equal(explorer.heat.get(cellKey(Math.floor(hotX), Math.floor(hotY))), 3);
	assert.equal(explorer.heat.get(cellKey(Math.floor(coolX), Math.floor(coolY))), 1);
});

const lengthM = (line) => line.slice(1).reduce((sum, [lng, lat], i) => sum + Math.hypot((lng - line[i][0]) / M_LNG, (lat - line[i][1]) / M_LAT), 0);

test("each road is one line however often it was driven, and junctions meet", () => {
	const main = [...at(0, 0), 0, ...at(1000, 0), 60];
	// The same road with a few metres of GPS error, then out and back along it within one trip.
	const noisy = [...at(0, 8), 0, ...at(1000, -6), 60];
	const thereAndBack = [...at(0, 0), 0, ...at(1000, 0), 60, ...at(0, 5), 120];
	const turnOff = [...at(0, 0), 0, ...at(500, 0), 30, ...at(500, 400), 60];
	const lines = roadNetwork([main, noisy, thereAndBack, turnOff]);
	const total = lines.reduce((sum, line) => sum + lengthM(line), 0);
	assert.ok(total > 1350 && total < 1480, `1000 m of main road and 400 m of side street, got ${Math.round(total)}`);
	const side = lines.find(line => line.some(([, lat]) => lat > at(0, 100)[1]));
	assert.ok(lines[0].some(([lng, lat]) => lng === side[0][0] && lat === side[0][1]), "the side street starts on the main road");
	// A gap too long to be a road is not drawn across.
	assert.equal(roadNetwork([[...at(0, 0), 0, ...at(100, 0), 5, ...at(5000, 0), 300, ...at(5100, 0), 310]]).length, 2);
});

test("road lines shade smoothly from cold to hot, and survive being sent to the phone", () => {
	const explorer = new Explorer();
	const long = { start: 1, track: [...at(0, 0), 0, ...at(1000, 0), 60] };
	const half = { start: 1, track: [...at(0, 0), 0, ...at(500, 0), 30] };
	explorer.seedHeatFromTracks([long, ...Array(7).fill(half)]);
	const roads = roadNetwork([long.track, half.track]);
	const lines = heatLines(roads, explorer.heat);
	const weights = lines.features.map(f => f.properties.w);
	assert.equal(Math.min(...weights), 0, "a road driven once is the coldest");
	assert.ok(Math.max(...weights) > 0.9, "a road driven eight times is hot");
	assert.ok(weights.every((w, i) => i === 0 || Math.abs(w - weights[i - 1]) < 0.25), `no hard steps: ${weights}`);
	const bounds = heatmapBounds(lines);
	assert.ok(bounds[2] - bounds[0] > 900 * M_LNG);
	assert.equal(heatmapBounds(heatLines([], explorer.heat)), null);

	const copy = decodeRoads(JSON.parse(JSON.stringify(encodeRoads(roads))));
	assert.equal(copy.length, roads.length);
	assert.ok(copy[0].length < roads[0].length / 10, "a straight road is sent as very few points");
	assert.ok(Math.abs(lengthM(copy[0]) - lengthM(roads[0])) < 5);
	assert.deepEqual(decodeRoads("junk"), []);
});

test("heat scale: once is cold, regular routes are hot, and one extreme road does not wash the rest out", () => {
	const counts = [...Array.from({ length: 99 }, (_, i) => 1 + (i % 20)), 4000];
	const scale = heatScale(counts);
	assert.equal(scale(1), 0);
	assert.ok(scale(2) < scale(5) && scale(5) < scale(12));
	assert.equal(scale(4000), 1);
	// A typical road keeps a spread of colours rather than all being blue.
	assert.ok(scale(5) > 0.4, String(scale(5)));
	assert.ok(scale(19) > 0.95, String(scale(19)));
	const few = heatScale([1, 1, 1]);
	assert.ok(few(1) === 0 && few(8) === 1);
});
