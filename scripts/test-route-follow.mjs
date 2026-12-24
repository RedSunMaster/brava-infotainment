import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

// Drives are replayed through the real code, frame by frame, with a receiver like the car's: a fix a second, late and a few metres out.
async function dataUrl(name) {
	const source = await readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
	let compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
	for (const match of compiled.matchAll(/from "\.\/(\w+)"/g)) compiled = compiled.replace(match[0], `from "${await dataUrl(match[1])}"`);
	return `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
}
const locate = await import(await dataUrl("routeLocate"));
const { RouteFollower } = await import(await dataUrl("routeFollow"));

const LAT = -43.5, PER_LAT = 1 / 111_195, PER_LNG = PER_LAT / Math.cos((LAT * Math.PI) / 180);
const at = (east, north) => [172.6 + east * PER_LNG, LAT + north * PER_LAT];
/** A line through these corners (metres), with a vertex every `gap`. */
function line(corners, gap = 15) {
	const out = [at(...corners[0])];
	for (let i = 1; i < corners.length; i++) {
		const [a, b] = [corners[i - 1], corners[i]], steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / gap);
		for (let s = 1; s <= steps; s++) out.push(at(a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps));
	}
	return out;
}
function random(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

/** Replays `car(t)` = { pos: [east, north], heading, speed } for `seconds`, and says what the drawn car did. */
function replay(route, car, seconds, { fps = 25, seed = 1, noise = 4, latency = 0.6 } = {}) {
	const cumulative = locate.cumulativeMeters(route), follower = new RouteFollower(), next = random(seed);
	const gauss = () => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(6.2832 * next());
	let drawn = at(...car(0).pos), wander = [0, 0], lastFix = 0, speed = car(0).speed;
	follower.start(route, cumulative, drawn, car(0).heading, speed);
	const frames = [];
	for (let t = 1 / fps; t < seconds; t += 1 / fps) {
		if (t - lastFix >= 1) {
			lastFix = t;
			const seen = car(Math.max(0, t - latency));
			wander = wander.map(w => w * 0.8 + gauss() * noise * 0.6);
			speed = seen.speed;
			follower.fix(at(seen.pos[0] + wander[0], seen.pos[1] + wander[1]), seen.heading, speed, drawn);
		}
		const following = follower.following;
		if (following) {
			const here = follower.step(1 / fps, speed);
			frames.push({ t, following, along: follower.along, bearing: here.bearing, moved: locate.metresBetween(drawn, here.pos), expected: speed / fps });
			drawn = here.pos;
		} else {
			drawn = at(...car(Math.max(0, t - latency)).pos);
			frames.push({ t, following, along: follower.along, bearing: car(t).heading, moved: 0, expected: speed / fps });
		}
	}
	// Facing right about, not merely round a corner.
	const turned = (a, b) => Math.abs(((a - b + 540) % 360) - 180) > 135;
	return {
		frames, follower,
		flips: frames.filter((f, i) => i && turned(f.bearing, frames[i - 1].bearing)).length,
		switches: frames.filter((f, i) => i && f.following !== frames[i - 1].following).length,
		back: Math.max(0, ...frames.map((f, i) => i && f.following && frames[i - 1].following ? frames[i - 1].along - f.along : 0)),
		lurch: Math.max(...frames.map(f => f.moved - f.expected)),
	};
}
const seeds = [1, 2, 3, 4, 5, 6, 7, 8];

test("on the line the car never goes back or lurches, at any speed or frame rate", () => {
	const route = line([[0, 0], [12_000, 0]]);
	for (const speed of [8, 14, 28]) for (const fps of [60, 25, 8, 5]) for (const seed of seeds.slice(0, 3)) {
		const drive = replay(route, t => ({ pos: [speed * t, 0], heading: 90, speed }), 120, { fps, seed });
		assert.equal(drive.back, 0, `${speed} m/s at ${fps} fps went back ${drive.back} m`);
		assert.ok(drive.lurch <= (0.6 * speed) / fps + 0.01, `${speed} m/s at ${fps} fps lurched ${drive.lurch} m`);
		const error = drive.frames.at(-1).along - speed * drive.frames.at(-1).t;
		assert.ok(Math.abs(error) < 45, `${speed} m/s at ${fps} fps ended ${error} m out`);
	}
});

test("a car park beside the road back does not put the car kilometres ahead", () => {
	// 3 km out to a stop and back, the way back drawn 8 m to the north. Half way out the car crawls through a car park 80 m to the north.
	const route = line([[0, 0], [3000, 0], [3000, 8], [0, 8]]);
	const car = t => {
		if (t < 100) return { pos: [14 * t, 0], heading: 90, speed: 14 };
		if (t < 120) return { pos: [1400, 4 * (t - 100)], heading: 0, speed: 4 };
		if (t < 160) return { pos: [1400 + 0.8 * (t - 120), 80], heading: 90, speed: 0.8 };
		if (t < 180) return { pos: [1432, 80 - 4 * (t - 160)], heading: 180, speed: 4 };
		return { pos: [1432 + 14 * (t - 180), 0], heading: 90, speed: 14 };
	};
	for (const seed of seeds) {
		const drive = replay(route, car, 230, { seed });
		const furthest = Math.max(...drive.frames.map(f => f.along - car(f.t).pos[0]));
		assert.ok(furthest < 60, `got ${furthest} m ahead`);
		assert.ok(drive.frames.at(-1).following);
	}
});

test("on a road out and back the car stays on the way out, then turns round once at the stop", () => {
	const route = line([[0, 0], [1500, 0], [1500, 6], [0, 6]]);
	const car = t => {
		if (t < 100) return { pos: [14 * t, 0], heading: 90, speed: 14 };
		if (t < 120) return { pos: [1400 + 5 * (t - 100), 0], heading: 90, speed: 5 };
		if (t < 130) return { pos: [1500, 0], heading: 90, speed: 0 };
		return { pos: [1500 - Math.min(14, (t - 130) * 2) * (t - 130) * 0.8, 6], heading: 270, speed: Math.min(14, (t - 130) * 2) };
	};
	for (const seed of seeds) {
		const drive = replay(route, car, 180, { seed });
		assert.ok(drive.frames.filter(f => f.t < 98).every(f => f.along < 1500), "stays on the way out");
		assert.ok(drive.flips <= 1, `the view turned ${drive.flips} times`);
		assert.ok(drive.frames.at(-1).along > 1600, "drives off on the way back");
	}
});

test("turning round lets go of the line once, without the view flapping", () => {
	const route = line([[0, 0], [6000, 0]], 8);
	const car = t => t < 100 ? { pos: [14 * t, 0], heading: 90, speed: 14 } : t < 106 ? { pos: [1400, 0], heading: 90 + 30 * (t - 100), speed: 4 } : { pos: [1400 - 14 * (t - 106), 0], heading: 270, speed: 14 };
	for (const seed of seeds) {
		const drive = replay(route, car, 200, { seed });
		assert.equal(drive.switches, 1);
		assert.ok(drive.flips <= 1, `the view turned ${drive.flips} times`);
	}
});

test("a new route takes over from where the car is drawn, without a step back", () => {
	const cumulative = locate.cumulativeMeters(line([[0, 0], [3000, 0]]));
	const route = line([[0, 0], [3000, 0]]);
	const follower = new RouteFollower();
	follower.start(route, cumulative, at(500, 0), 90, 25);
	for (let i = 0; i < 20; i++) follower.step(0.04, 25);
	const before = follower.along;
	const { pos } = follower.step(0.04, 25);
	// A stop is added: another route from a fix some way back.
	const next = line([[480, 0], [2000, 0], [2000, 900]]);
	follower.start(next, locate.cumulativeMeters(next), pos, 90, 25);
	assert.ok(Math.abs(follower.along - (before + 1 - 480)) < 0.1);
	const after = follower.step(0.04, 25);
	assert.ok(Math.abs(locate.metresBetween(pos, after.pos) - 1) < 0.05);
});

test("joining the line again is a glide", () => {
	const route = line([[0, 0], [3000, 0]]);
	const follower = new RouteFollower();
	follower.start(route, locate.cumulativeMeters(route), at(100, 0), 90, 14);
	follower.fix(at(200, 45), 90, 14, at(200, 45));
	assert.equal(follower.following, false);
	let drawn = at(312, 18);
	follower.fix(at(300, 12), 90, 14, drawn);
	assert.equal(follower.following, true);
	for (let i = 0; i < 50; i++) {
		const { pos } = follower.step(0.04, 14);
		assert.ok(locate.metresBetween(drawn, pos) < 2.5);
		assert.ok(pos[0] > drawn[0], "never backwards");
		drawn = pos;
	}
	assert.ok(Math.abs(drawn[1] - LAT) / PER_LAT < 0.5);
});

test("a car standing still is not moved by the GPS wandering", () => {
	const route = line([[0, 0], [3000, 0]]);
	const drive = replay(route, () => ({ pos: [700, 0], heading: 90, speed: 0 }), 120);
	assert.ok(Math.max(...drive.frames.map(f => f.moved)) < 0.09);
	assert.ok(Math.abs(drive.frames.at(-1).along - 700) < 15);
});

test("turning round shortly before a stop does not count as driving back from it", () => {
	const route = line([[0, 0], [3000, 0], [0, 0]]), cumulative = locate.cumulativeMeters(route), stop = (route.length - 1) / 2;
	// 300 m short of the stop, back 120 m, round again and on to the stop.
	const path = t => t < 225 ? [12 * t, 90] : t < 235 ? [2700 - 12 * (t - 225), 270] : [2580 + 12 * (t - 235), 90];
	const follower = new RouteFollower();
	follower.start(route, cumulative, at(0, 0), 90, 12);
	let hint = 0, drawn = at(0, 0);
	for (let t = 1; t < 265; t++) {
		const [east, heading] = path(t);
		follower.fix(at(east, 0), heading, 12, drawn, { legEnd: stop });
		const located = locate.locateOnRoute(route, cumulative, at(east, 0), hint, 12, heading, stop);
		hint = located.segment;
		assert.ok(located.along < 3000 && Math.abs(located.along - east) < 1, `at ${east} m the car was put at ${Math.round(located.along)} m`);
		for (let i = 0; i < 25; i++) drawn = follower.following ? follower.step(0.04, 12).pos : at(east, 0);
		assert.ok(follower.along < 3001, "the drawn car stays on the way out");
	}
	// Once there, the way back is open.
	const leaving = locate.locateOnRoute(route, cumulative, at(2970, 0), stop - 1, 12, 270, stop);
	assert.ok(leaving.along > 3000);
});

test("with the signal gone for good the car stops, instead of driving down the route on its own", () => {
	const route = line([[0, 0], [6000, 0]]);
	const follower = new RouteFollower();
	follower.start(route, locate.cumulativeMeters(route), at(1000, 0), 90, 1.9);
	follower.fix(at(1000, 0), 90, 1.9, at(1000, 0));
	for (let i = 0; i < 600 * 25; i++) follower.step(0.04, 1.9);
	assert.ok(follower.along < 1012, `drove itself to ${Math.round(follower.along)} m`);
	// Fixes, or estimates of them, set it going again.
	follower.fix(at(1012, 0), 90, 10, at(1010, 0));
	const before = follower.along;
	for (let i = 0; i < 25; i++) follower.step(0.04, 10);
	assert.ok(follower.along > before + 8);
});

test("a stop added behind the car does not put the car past it", () => {
	for (const behind of [150, 300, 390]) {
		const route = line([[0, 0], [-behind, 0], [6000, 0]]), cumulative = locate.cumulativeMeters(route);
		const stop = locate.segmentAtDistance(cumulative, behind + 1);
		const follower = new RouteFollower();
		follower.start(route, cumulative, at(0, 0), 90, 14, stop);
		assert.ok(follower.along < 5, `started ${Math.round(follower.along)} m along`);
	}
});

test("the first fix after a gap is matched from where the car was before it", () => {
	// Out to a stop at 2000 m and back. The signal went at 1400 m, the estimate ran on to 1925 m, and the car had only waited.
	const route = line([[0, 0], [2000, 0], [0, 0]]), cumulative = locate.cumulativeMeters(route), stop = (route.length - 1) / 2;
	const from = locate.segmentAtDistance(cumulative, 1390), follower = new RouteFollower();
	follower.start(route, cumulative, at(1925, 0), 90, 12);
	follower.fix(at(1925, 0), 90, 12, at(1925, 0), { legEnd: stop });
	follower.fix(at(1400, 0), 90, 12, at(1925, 0), { from });
	assert.ok(Math.abs(follower.along - 1400) < 1, `put at ${Math.round(follower.along)} m`);
});
