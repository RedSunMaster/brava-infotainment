import type { NormalizedManeuver, NormalizedRoute } from "./routing";
import { bearingBetween, cumulativeMeters, pointAtDistance } from "./routeLocate";

// Mapbox says what they are; the offline router numbers them: 26 into the roundabout, 27 out of it.
export const isRoundabout = (type: NormalizedManeuver["type"]): boolean => typeof type === "number" ? type === 26 || type === 27 : /roundabout|rotary/.test(type);

/** The roads in and out are measured between these distances (metres) from the ring: closer in, they bend towards it. */
const NEAR_M = 10;
const FAR_M = 50;
/** An exit nearer than this to the way in is the way back, taken all the way round. */
const FIRST_EXIT_DEG = 30;

/**
 * Works out from the route line which way each roundabout is left, for the offline routes, which only say which exit it is. (With Mapbox
 * the angle comes with the route.)
 */
export function withRoundaboutExits(route: NormalizedRoute): NormalizedRoute {
	const { coords, maneuvers } = route;
	if (coords.length < 2 || !maneuvers.some(step => step.type === 26)) return route;
	const cumulative = cumulativeMeters(coords);
	const total = cumulative[coords.length - 1];
	const heading = (from: number, to: number) => bearingBetween(pointAtDistance(coords, cumulative, from).pos, pointAtDistance(coords, cumulative, to).pos);
	const angles = new Map<number, number>();
	maneuvers.forEach((step, index) => {
		if (step.type !== 26 || maneuvers[index + 1]?.type !== 27) return;
		const enter = cumulative[step.begin_shape_index], leave = cumulative[maneuvers[index + 1].begin_shape_index];
		if (enter < NEAR_M * 2 || total - leave < NEAR_M * 2) return; // Too little road to tell its direction from.
		const degrees = (heading(leave + NEAR_M, leave + FAR_M) - heading(enter - FAR_M, enter - NEAR_M) + 540) % 360;
		const exit = degrees < FIRST_EXIT_DEG ? 360 : degrees;
		angles.set(index, exit).set(index + 1, exit);
	});
	return { ...route, maneuvers: maneuvers.map((step, index) => angles.has(index) ? { ...step, exitDegrees: angles.get(index) } : step) };
}
