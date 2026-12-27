import type { NormalizedManeuver } from "./routing";
import { bearingBetween, cumulativeMeters, locateOnRoute, metresBetween, OFF_TRACK_ENTER_M, type Point } from "./routeLocate";

/** A place to pass through on the way to the destination. */
export interface TripStop {
	coords: Point;
	name: string;
	/** The building itself, where the pin goes; the route is worked out to `coords`. */
	building?: Point;
}

/** How close counts as there: tight while moving, so it is not announced early; looser once pulled up, for parking nearby. */
const MOVING_M = 30;
const PULLED_UP_M = 60;

/** `kerb` is where the route pulls up for the stop, which is what gets you there when the building is set back from the road. */
export function metresToStop(pos: Point, stop: TripStop, kerb?: Point): number {
	return Math.min(...[stop.coords, stop.building, kerb].flatMap(place => place ? [metresBetween(pos, place)] : []));
}

export const reachedStop = (pos: Point, stop: TripStop, speedMs: number, kerb?: Point): boolean =>
	metresToStop(pos, stop, kerb) < (speedMs < 2 ? PULLED_UP_M : MOVING_M);

/** How the car has gone by the next stop, to tell when it is being driven past. Distances in metres. */
export interface StopApproach {
	stop: TripStop;
	closest: number;
	/** The furthest it has been since it was closest. */
	farthest: number;
	/** It left the route while near the stop: on the route, driving away from a stop can be the way to its door. */
	left: boolean;
}
/** Leaving the route this close to a stop can mean it is being passed by. */
const NEAR_STOP_M = 300;
/** Moving away, or coming back, only counts after this much. */
const TURNED_M = 100;

export function followStop(before: StopApproach | null, stop: TripStop, metres: number): StopApproach {
	if (before?.stop !== stop) return { stop, closest: metres, farthest: metres, left: false };
	if (metres < before.farthest - TURNED_M) return { stop, closest: metres, farthest: metres, left: false };
	if (metres < before.closest) return { ...before, closest: metres, farthest: metres };
	return { ...before, farthest: Math.max(before.farthest, metres) };
}

export const leftRoute = (approach: StopApproach): StopApproach => approach.closest < NEAR_STOP_M ? { ...approach, left: true } : approach;

export const drivenPast = (approach: StopApproach): boolean => approach.left && approach.farthest - approach.closest > TURNED_M;

// Mapbox says "arrive"; the offline router numbers its arrivals 4, 5 and 6.
export const isArrivalType = (type: number | string): boolean => type === "arrive" || [4, 5, 6].includes(Number(type));

/**
 * The manoeuvre where the route reaches stop `index` of the `count` still to come. Counted back from the destination, because a
 * route made before a stop was reached still has that stop's arrival in it.
 */
export function stopArrivalStep(maneuvers: NormalizedManeuver[], count: number, index: number): number | undefined {
	const arrivals = maneuvers.flatMap((step, at) => isArrivalType(step.type) ? [at] : []);
	return arrivals[arrivals.length - 1 - count + index];
}

/** Which of the stops still to come the manoeuvre at `step` arrives at, or null if it arrives at none of them. */
export function stopAtStep(maneuvers: NormalizedManeuver[], count: number, step: number): number | null {
	for (let index = 0; index < count; index++) if (stopArrivalStep(maneuvers, count, index) === step) return index;
	return null;
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
	if (to < 0 || to >= list.length) return list;
	const next = [...list];
	next.splice(to, 0, ...next.splice(from, 1));
	return next;
}

/** The stops for a route that has just arrived, without those reached (`before` but not `now` still to come) while it was being worked out. */
export function withoutReached(stops: TripStop[], before: TripStop[], now: TripStop[]): TripStop[] {
	return stops.filter(stop => now.includes(stop) || !before.includes(stop));
}

/** This close is the same place: the pin on a building and the kerb outside it, say. */
const SAME_PLACE_M = 50;

/** Whether the trip already goes to this place. */
export function isOnTrip(place: Pick<TripStop, "coords" | "building">, trip: Pick<TripStop, "coords" | "building">[]): boolean {
	const points = (item: Pick<TripStop, "coords" | "building">) => item.building ? [item.coords, item.building] : [item.coords];
	return trip.some(item => points(item).some(a => points(place).some(b => metresBetween(a, b) < SAME_PLACE_M)));
}

/** A route shown before it is accepted is good as it is until the car has gone this far. */
const PREVIEW_MOVED_M = 100;

/**
 * Whether a route by way of `stopCount` stops, asked for at `from`, can still be driven from here: the car has hardly moved, or is on the
 * way to the first stop and going the right way. Otherwise it would start behind the car, perhaps up a road already passed.
 */
export function routeStillFits(route: { coords: Point[]; maneuvers: NormalizedManeuver[] }, stopCount: number, from: Point, pos: Point, speedMs: number, headingDeg: number): boolean {
	if (metresBetween(from, pos) < PREVIEW_MOVED_M) return true;
	const arrival = stopCount ? stopArrivalStep(route.maneuvers, stopCount, 0) : undefined;
	const coords = arrival == null ? route.coords : route.coords.slice(0, route.maneuvers[arrival].begin_shape_index + 1);
	if (coords.length < 2) return false;
	const at = locateOnRoute(coords, cumulativeMeters(coords), pos, 0, speedMs, headingDeg);
	if (at.offsetM > OFF_TRACK_ENTER_M) return false;
	const turned = Math.abs(((bearingBetween(coords[at.segment], coords[at.segment + 1]) - headingDeg + 540) % 360) - 180);
	return speedMs <= 2 || turned < 100;
}

export const shortName = (name: string): string => name.split(",")[0];
