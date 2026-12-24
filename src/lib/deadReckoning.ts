import { cumulativeMeters, locateOnRoute, nextWrongWay, OFF_TRACK_ENTER_M } from "./routeLocate";

export type Point = [number, number];

/** No fix for this long means the signal is lost (a tunnel, a car park), not just a late update. */
export const STALE_MS = 3000;
/** Below this the car is treated as stopped, so a lost signal does not make it drift. */
export const MIN_SPEED_MS = 2;
/** Give up estimating after this long; a guess that old is not a position. */
export const MAX_ESTIMATE_MS = 120_000;
/** An estimate ends this far before the next stop: only a real fix says the car got there. */
const BEFORE_STOP_M = 75;

export interface LastFix {
	pos: Point;
	time: number;
	speed: number;
	heading?: number;
	/** Which pass of which route the car was on, for a route that comes back along the same road. */
	on?: { coords: Point[]; segment: number };
}

const EARTH_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

function metres(a: Point, b: Point): number {
	const dLat = toRad(b[1] - a[1]);
	const dLon = toRad(b[0] - a[0]);
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
	return EARTH_M * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function bearing(a: Point, b: Point): number {
	const dLon = toRad(b[0] - a[0]);
	const y = Math.sin(dLon) * Math.cos(toRad(b[1]));
	const x = Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) - Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(dLon);
	return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export interface Estimate { pos: Point; bearing: number; /** True once the estimate has run out of route. */ atEnd: boolean }

/**
 * Where the car is after driving `distanceM` further along the route from `from`.
 * `from` is first projected onto the nearest part of the route (near `segment`, when it is known which pass the car was on), then
 * the distance is walked forward.
 */
export function advanceAlongRoute(coords: Point[], from: Point, distanceM: number, segmentHint?: number): Estimate | null {
	if (coords.length < 2 || !Number.isFinite(distanceM)) return null;
	let remaining = Math.max(0, distanceM);
	let { segment, t } = locateOnRoute(coords, cumulativeMeters(coords), from, segmentHint);
	for (; segment < coords.length - 1; segment++) {
		const a = coords[segment];
		const b = coords[segment + 1];
		const left = metres(a, b) * (1 - t);
		if (remaining <= left) {
			const length = metres(a, b);
			const along = length === 0 ? 1 : t + remaining / length;
			return { pos: [a[0] + (b[0] - a[0]) * along, a[1] + (b[1] - a[1]) * along], bearing: bearing(a, b), atEnd: false };
		}
		remaining -= left;
		t = 0;
	}
	const last = coords[coords.length - 1];
	return { pos: last, bearing: bearing(coords[coords.length - 2], last), atEnd: true };
}

/**
 * How far the car has probably travelled since the last real fix, or null when it should
 * not be estimated: the signal is fine, the car was stopped, or too long has passed.
 */
export function estimatedDistance(now: number, fix: LastFix | null): number | null {
	if (!fix || !Number.isFinite(fix.speed) || fix.speed < MIN_SPEED_MS) return null;
	const elapsed = now - fix.time;
	if (elapsed < STALE_MS || elapsed > MAX_ESTIMATE_MS) return null;
	return (fix.speed * elapsed) / 1000;
}

/**
 * Where the car is by now while the signal is lost. Measured from the last real fix, or, when the route is replaced in the meantime, from
 * the last estimate: the new route starts there, so counting from the fix again would put the car that much too far along it.
 */
export class GapEstimator {
	private fix: LastFix | null = null;
	private from: { coords: Point[]; pos: Point; time: number; segment?: number; heading?: number } | null = null;
	private last: { pos: Point; time: number } | null = null;

	/** Null when there is nothing to go on: see estimatedDistance, or the car was not driving along the route when the signal went. */
	estimate(now: number, fix: LastFix | null, coords: Point[], legEnd?: number): Estimate | null {
		if (!fix || estimatedDistance(now, fix) == null || coords.length < 2) return null;
		if (this.fix !== fix || !this.from) {
			this.fix = fix;
			this.from = { coords: fix.on?.coords ?? coords, pos: fix.pos, time: fix.time, segment: fix.on?.segment, heading: fix.heading };
			this.last = null;
		}
		if (this.from.coords !== coords) this.from = { coords, pos: this.last?.pos ?? fix.pos, time: this.last?.time ?? fix.time, segment: 0 };
		const { pos, time, segment, heading } = this.from;
		// Off the route (a car park, a missed turn) or driving back along it, the route does not say where the car is going.
		const cumulative = cumulativeMeters(coords);
		const located = locateOnRoute(coords, cumulative, pos, segment);
		if (located.offsetM > OFF_TRACK_ENTER_M || (heading != null && nextWrongWay(0, coords, located, heading, fix.speed) > 0)) return null;
		const distance = (fix.speed * (now - time)) / 1000;
		if (legEnd != null && located.segment < legEnd && located.along + distance > cumulative[legEnd] - BEFORE_STOP_M) return null;
		const estimate = advanceAlongRoute(coords, pos, distance, segment);
		if (estimate && !estimate.atEnd) this.last = { pos: estimate.pos, time: now };
		return estimate;
	}
}
