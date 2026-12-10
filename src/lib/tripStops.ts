import type { NormalizedManeuver } from "./routing";
import { metresBetween, type Point } from "./routeLocate";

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
export function reachedStop(pos: Point, stop: TripStop, speedMs: number, kerb?: Point): boolean {
	const within = speedMs < 2 ? PULLED_UP_M : MOVING_M;
	return [stop.coords, stop.building, kerb].some(place => !!place && metresBetween(pos, place) < within);
}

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

export const shortName = (name: string): string => name.split(",")[0];
