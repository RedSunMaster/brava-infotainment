import type { NormalizedRoute } from "./routing";
import { routeDifference } from "./fasterRoute";
import { cumulativeMeters, segmentAtDistance, type Point } from "./routeLocate";

/** This little of a fresh route may lie away from the one being driven for it to be the same road: a GPS wobble at the start, not a different street. */
const AWAY_FRACTION = 0.02;
/** ...and they have to be about as long, or one of them has a loop in it that the other has not. The car moves on while the answer comes. */
const LENGTH_M = 300;
const LENGTH_FRACTION = 0.02;
/** Traffic older than this is out of date: two checks have gone by without any. */
const TRAFFIC_OLD_MS = 3.5 * 60_000;
/** With less than this left of a step, its pace on the fresh route says nothing about the whole of it. */
const SHORT_M = 50;

export const trafficIsOld = (updatedAt: number, now: number): boolean => now - updatedAt > TRAFFIC_OLD_MS;

/** Whether a route asked for from where the car is now runs along what is left of the route being driven. */
export function isSameRoad(fresh: Point[], ahead: Point[]): boolean {
	if (fresh.length < 2 || ahead.length < 2) return false;
	const length = cumulativeMeters(ahead)[ahead.length - 1];
	if (Math.abs(cumulativeMeters(fresh)[fresh.length - 1] - length) > Math.max(LENGTH_M, length * LENGTH_FRACTION)) return false;
	return routeDifference(fresh, ahead) <= AWAY_FRACTION && routeDifference(ahead, fresh) <= AWAY_FRACTION;
}

/**
 * The route being driven, with the times, traffic, incidents, closures and speed limits of a fresh answer for the same road.
 *
 * The line and the turns stay exactly as they are, so guidance does not start again (and say the turn again) at every update. The fresh
 * route begins at the car and this one where the trip began, so places on them are matched by how far they are from the destination.
 */
export function withLiveTraffic(current: NormalizedRoute, fresh: NormalizedRoute): NormalizedRoute {
	const here = cumulativeMeters(current.coords), there = cumulativeMeters(fresh.coords);
	const ahead = here[here.length - 1] - there[there.length - 1];
	/** A segment of the fresh route for each of this one, or null for those already driven. */
	const segments = here.slice(1).map((end, index) => {
		const middle = (here[index] + end) / 2 - ahead;
		return middle < 0 ? null : segmentAtDistance(there, middle);
	});
	const perSegment = <T,>(old: T[] | undefined, live: T[] | undefined, none: T): T[] | undefined => live && segments.map((segment, index) => (segment == null ? old?.[index] : live[segment]) ?? none);
	const vertex = (index: number): number => {
		const metres = there[Math.min(index, there.length - 1)] + ahead;
		const segment = segmentAtDistance(here, metres);
		return metres - here[segment] > here[segment + 1] - metres ? segment + 1 : segment;
	};

	// Seconds from the car to a place on the fresh route.
	const starts = fresh.maneuvers.map(step => there[Math.min(step.begin_shape_index, there.length - 1)]);
	const secondsTo = (metres: number): number => fresh.maneuvers.reduce((sum, step, index) => {
		const length = (starts[index + 1] ?? there[there.length - 1]) - starts[index];
		return sum + (length > 0 ? step.time * Math.max(0, Math.min(1, (metres - starts[index]) / length)) : metres >= starts[index] ? step.time : 0);
	}, 0);
	const maneuvers = current.maneuvers.map((step, index) => {
		const next = current.maneuvers[index + 1];
		const from = here[Math.min(step.begin_shape_index, here.length - 1)] - ahead;
		const to = here[Math.min(next?.begin_shape_index ?? here.length - 1, here.length - 1)] - ahead;
		if (to <= from || to < SHORT_M) return step;
		// The step being driven began before the fresh route does: what is left of it sets the pace for all of it.
		return { ...step, time: (secondsTo(to) - secondsTo(Math.max(0, from))) * (to - from) / (to - Math.max(0, from)) };
	});

	return {
		...current,
		maneuvers,
		congestion: perSegment(current.congestion, fresh.congestion, "unknown"),
		speedLimits: perSegment(current.speedLimits, fresh.speedLimits, null),
		incidents: fresh.incidents?.map(item => ({ ...item, index: vertex(item.index), ...(item.end == null ? {} : { end: vertex(item.end) }) })),
		closures: fresh.closures?.map(item => ({ start: vertex(item.start), end: Math.max(vertex(item.start) + 1, vertex(item.end)) })),
		trafficDelaySeconds: fresh.trafficDelaySeconds,
		legSeconds: fresh.legSeconds,
	};
}
