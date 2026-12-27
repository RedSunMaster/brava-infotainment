export type Point = [number, number];

const EARTH_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

export function metresBetween(a: Point, b: Point): number {
	const dLat = toRad(b[1] - a[1]);
	const dLon = toRad(b[0] - a[0]);
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
	return EARTH_M * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function bearingBetween(a: Point, b: Point): number {
	const dLon = toRad(b[0] - a[0]);
	const y = Math.sin(dLon) * Math.cos(toRad(b[1]));
	const x = Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) - Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(dLon);
	return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Distance along the route, in metres, at every vertex. */
export function cumulativeMeters(coords: Point[]): number[] {
	const out = new Array<number>(coords.length);
	let total = 0;
	for (let i = 0; i < coords.length; i++) {
		if (i) total += metresBetween(coords[i - 1], coords[i]);
		out[i] = total;
	}
	return out;
}

/** The segment (vertex index) containing `distance`, by binary search. */
export function segmentAtDistance(cumulative: number[], distance: number): number {
	const last = cumulative.length - 2;
	if (last < 0) return 0;
	if (distance <= 0) return 0;
	if (distance >= cumulative[last + 1]) return last;
	let low = 0;
	let high = last;
	while (low < high) {
		const mid = (low + high + 1) >> 1;
		if (cumulative[mid] <= distance) low = mid;
		else high = mid - 1;
	}
	return low;
}

export interface RoutePoint { pos: Point; bearing: number; segment: number }

/** Position and heading `distance` metres along the route (clamped to its ends). */
export function pointAtDistance(coords: Point[], cumulative: number[], distance: number): RoutePoint {
	if (coords.length < 2) return { pos: coords[0] ?? [0, 0], bearing: 0, segment: 0 };
	const segment = segmentAtDistance(cumulative, distance);
	const a = coords[segment];
	const b = coords[segment + 1];
	const length = cumulative[segment + 1] - cumulative[segment];
	const t = length > 0 ? Math.min(1, Math.max(0, (distance - cumulative[segment]) / length)) : 0;
	return { pos: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], bearing: bearingBetween(a, b), segment };
}

export interface Located {
	/** The segment the position projects onto (it runs from this vertex to the next). */
	segment: number;
	/** How far along that segment, 0 to 1. */
	t: number;
	/** Metres along the whole route. */
	along: number;
	/** How far the position is from the route, in metres. */
	offsetM: number;
}

/** A hit within this many metres of the route is trusted without searching the whole route. */
const ACCEPT_M = 60;
const WINDOW_BACK = 8;
/** The search always reaches at least this far back: in towns eight vertices can be fifty metres. */
const WINDOW_BACK_M = 200;
const WINDOW_AHEAD = 500;
/** This close to the next stop, the car may be matched to the road on from it as well. */
const LEG_OPEN_M = 60;

function project(coords: Point[], cumulative: number[], pos: Point, segment: number): Located {
	const a = coords[segment];
	const b = coords[segment + 1];
	const scale = Math.cos(toRad(pos[1]));
	const dx = (b[0] - a[0]) * scale;
	const dy = b[1] - a[1];
	const lengthSquared = dx * dx + dy * dy;
	const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, (((pos[0] - a[0]) * scale) * dx + (pos[1] - a[1]) * dy) / lengthSquared));
	const projected: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
	return { segment, t, along: cumulative[segment] + (cumulative[segment + 1] - cumulative[segment]) * t, offsetM: metresBetween(pos, projected) };
}

/**
 * Near the last known place, a pass of the route further along (or behind) only wins if it is clearly closer: each metre along
 * the route away from `hintAlong` counts as this many metres off the line. Where a multi-stop route crosses or runs back over
 * itself, both passes are under the car, and the nearer one by a metre of GPS noise could be a later leg kilometres ahead.
 */
const AHEAD_COST = 0.05;
const BEHIND_COST = 0.2;

/** Slower than this a receiver's heading is not to be trusted. */
const HEADING_SPEED_MS = 3;
/** A pass of the route running the other way than the car is heading counts as this much further off. */
const AGAINST_DEG = 100;
const AGAINST_COST_M = 40;

const angleBetween = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);
const againstBy = (coords: Point[], segment: number, heading: number): number => angleBetween(bearingBetween(coords[segment], coords[segment + 1]), heading);

function bestIn(coords: Point[], cumulative: number[], pos: Point, from: number, to: number, hintAlong?: number, heading?: number): Located | null {
	let best: Located | null = null;
	let bestScore = Infinity;
	for (let i = from; i <= to; i++) {
		const hit = project(coords, cumulative, pos, i);
		const jump = hintAlong == null ? 0 : hit.along - hintAlong;
		let score = hit.offsetM + (jump >= 0 ? jump * AHEAD_COST : -jump * BEHIND_COST);
		if (score >= bestScore) continue;
		if (heading != null && againstBy(coords, i, heading) > AGAINST_DEG) score += AGAINST_COST_M;
		if (score < bestScore) { best = hit; bestScore = score; }
	}
	return best;
}

/** What is known about where on the route the car can be. */
export interface RouteBounds {
	/** The vertex of the next stop. */
	legEnd?: number;
	/** The first fix after a gap: the segment of the last real one. Estimates have moved every other idea of where the car is. */
	from?: number;
}

/**
 * The last segment the car can be on: the one before the next stop (`legEnd`), until the car gets there. The route after the stop is not
 * where the car is, however well it fits: turning round on the way to a stop looks just like driving back from it.
 */
export function lastOpenSegment(coords: Point[], cumulative: number[], pos: Point, hintSegment: number, legEnd?: number): number {
	const last = coords.length - 2;
	const held = legEnd != null && hintSegment < legEnd && legEnd <= last && cumulative[legEnd] - cumulative[hintSegment] > LEG_OPEN_M && metresBetween(pos, coords[legEnd]) > LEG_OPEN_M;
	return held ? legEnd - 1 : last;
}

/**
 * Where a position sits on the route. It looks near `hintSegment` first, so a route that
 * passes the same spot twice (a loop, or out and back) cannot make the position jump to the
 * other pass; only when nothing nearby is close does it search the whole route, where a pass far from the
 * hint still has to be clearly closer (a car park at a stop can be nearer to the road back, kilometres on).
 * With the car's speed and heading, a pass running the other way is only taken when nothing else fits.
 * `legEnd` is the vertex of the next stop (see lastOpenSegment).
 */
export function locateOnRoute(coords: Point[], cumulative: number[], pos: Point, hintSegment?: number, speedMs = 0, headingDeg?: number, legEnd?: number): Located {
	let last = coords.length - 2;
	if (last < 0) return { segment: 0, t: 0, along: 0, offsetM: coords[0] ? metresBetween(pos, coords[0]) : Infinity };
	const hint = Math.min(Math.max(0, hintSegment ?? 0), last);
	if (hintSegment != null) last = lastOpenSegment(coords, cumulative, pos, hint, legEnd);
	const hintAlong = hintSegment == null ? undefined : cumulative[hint];
	const heading = speedMs > HEADING_SPEED_MS ? headingDeg : undefined;
	const back = Math.min(hint - WINDOW_BACK, segmentAtDistance(cumulative, cumulative[hint] - WINDOW_BACK_M));
	const near = bestIn(coords, cumulative, pos, Math.max(0, back), Math.min(last, hint + WINDOW_AHEAD), hintAlong, heading);
	if (near && near.offsetM <= ACCEPT_M) return near;
	const all = bestIn(coords, cumulative, pos, 0, last, hintAlong, heading)!;
	if (hintAlong != null) return all;
	return near && near.offsetM <= all.offsetM ? near : all;
}

/** Index of the route vertex nearest to the position, searched near the last known place first. */
export function nearestVertex(coords: Point[], cumulative: number[], pos: Point, hintSegment = 0): number {
	const located = locateOnRoute(coords, cumulative, pos, hintSegment);
	return located.t >= 0.5 ? Math.min(coords.length - 1, located.segment + 1) : located.segment;
}

/** A fix this close (metres) to where the car should be by now differs by noise, and is followed half way; further off, it is believed. */
const NOISE_M = 20;
/** This far off, one fix alone is not believed at all: where a route passes close to itself, a stray fix can fit a part of it far ahead. */
const DOUBT_M = 60;
/** Slower than this the car is standing: only the noise moves. */
const STANDING_MS = 0.5;

/**
 * How far along the route the car is, in metres, from one GPS fix to the next. The fixes are projected onto the line, which takes out the
 * sideways noise; the noise along it is taken out against how far the car must have driven at its speed, so (unlike with an average of
 * the last few positions) the distance does not run behind the car.
 */
export class RouteProgress {
	private along: number | null = null;
	private time = 0;
	/** The last fix was too far from where the car should be, and is only believed if the next one agrees. */
	doubted = false;

	/** Not on the route, or a new route: the next fix is taken as it is. */
	lose(): void {
		this.along = null;
		this.doubted = false;
	}

	/** A place that is certain (or all there is to go on). */
	place(along: number, now: number): number {
		this.along = along;
		this.time = now;
		this.doubted = false;
		return along;
	}

	fix(seen: number, speedMs: number, now: number): number {
		if (this.along == null) return this.place(seen, now);
		const expected = this.along + (speedMs * (now - this.time)) / 1000;
		const off = Math.abs(seen - expected);
		if (off > DOUBT_M && !this.doubted) {
			this.place(expected, now);
			this.doubted = true;
			return expected;
		}
		if (off > NOISE_M) return this.place(seen, now);
		return this.place(speedMs < STANDING_MS ? this.along : Math.max(this.along, (expected + seen) / 2), now);
	}
}

/** Caches the cumulative distances for the most recent route, so callers need not recompute them. */
export function routeCache() {
	let key: Point[] | null = null;
	let value: number[] = [];
	return (coords: Point[]): number[] => {
		if (key !== coords) { key = coords; value = cumulativeMeters(coords); }
		return value;
	};
}

/** The puck leaves the route line (and follows the GPS position and heading) beyond this many metres from it... */
export const OFF_TRACK_ENTER_M = 30;
/** ...and rejoins it once back within this many; the gap stops a car running alongside the line flickering between the two. */
export const OFF_TRACK_EXIT_M = 15;

/** Whether the car is off the route line, given whether it was and how far from the line the latest fix is. */
export function nextOffTrack(wasOff: boolean, offsetM: number): boolean {
	return wasOff ? offsetM > OFF_TRACK_EXIT_M : offsetM > OFF_TRACK_ENTER_M;
}

/** After this many fixes against the route the car is not following it (one alone can be a hairpin or a bad heading)... */
export const WRONG_WAY_FIXES = 2;
/** ...and after this many it needs a new one. */
export const WRONG_WAY_REROUTE_FIXES = 4;

/**
 * Counts the fixes in a row where the car drives along the route line the wrong way (it turned round). It is still right on the line
 * then, so its distance from it says nothing. The count holds until the car is seen to go the route's way again.
 */
export function nextWrongWay(count: number, coords: Point[], located: Located, headingDeg: number, speedMs: number): number {
	if (speedMs <= HEADING_SPEED_MS || coords.length < 2) return count;
	const off = againstBy(coords, located.segment, headingDeg);
	if (off < 60) return 0;
	return off > 120 && located.offsetM <= 35 ? count + 1 : count;
}
