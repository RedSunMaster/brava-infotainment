import type { NormalizedManeuver, NormalizedRoute } from "./routing";
import { bearingBetween, cumulativeMeters, locateOnRoute, type Point } from "./routeLocate";
import { stopArrivalStep, type TripStop } from "./tripStops";

/**
 * The route being driven, kept in a file beside the trip (see tripRouteMain.ts), so that guidance carries on after the car has been
 * switched off somewhere without signal. Pure logic. Raise VERSION when a route changes shape: one from an older app is then left alone.
 */
const VERSION = 1;
/** The car has to be this close to the line to carry on along it. */
const NEAR_M = 50;
/** A pass of the route running the other way than the car was facing counts as this much further off. */
const AGAINST_M = 40;

export interface SavedRoute { end: Point; stops: Point[]; route: Pick<NormalizedRoute, "coords" | "maneuvers" | "speedLimits" | "incidents" | "closures"> }

/** What goes in the file. Traffic is left out: it would be old by the time this is read. */
export function packRoute({ coords, maneuvers, speedLimits, incidents, closures }: NormalizedRoute, end: Point, stops: Point[]): string {
	return JSON.stringify({ version: VERSION, end, stops, route: { coords, maneuvers, speedLimits, incidents, closures } });
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isPoint = (value: unknown): value is Point => Array.isArray(value) && value.length === 2 && value.every(isNumber);
const listOf = <T,>(value: unknown, fits: (item: T) => boolean): T[] | undefined => Array.isArray(value) && value.every(item => !!item && fits(item as T)) ? value as T[] : undefined;

function readStep(step: NormalizedManeuver, last: number): NormalizedManeuver | null {
	if (!step || typeof step.instruction !== "string" || !["string", "number"].includes(typeof step.type) || !isNumber(step.length) || !isNumber(step.time)) return null;
	if (!Number.isInteger(step.begin_shape_index) || step.begin_shape_index < 0 || step.begin_shape_index > last) return null;
	return {
		...step,
		lanes: listOf(step.lanes, lane => Array.isArray(lane.indications)),
		junctions: listOf(step.junctions, view => isNumber(view.distance) && typeof view.url === "string"),
	};
}

/** The route in the file, or null when there is none, it is damaged or it is from another version. */
export function parseRoute(raw: unknown): SavedRoute | null {
	try {
		const saved = JSON.parse(typeof raw === "string" ? raw : "null");
		if (saved?.version !== VERSION || !isPoint(saved.end) || !Array.isArray(saved.stops) || !saved.stops.every(isPoint)) return null;
		const { coords, maneuvers, speedLimits, incidents, closures } = saved.route;
		if (!Array.isArray(coords) || coords.length < 2 || !coords.every(isPoint) || !Array.isArray(maneuvers) || maneuvers.length < 2) return null;
		const steps = maneuvers.map(step => readStep(step, coords.length - 1));
		if (steps.some((step, index) => !step || (index > 0 && step.begin_shape_index < steps[index - 1]!.begin_shape_index))) return null;
		return {
			end: saved.end, stops: saved.stops,
			route: {
				coords, maneuvers: steps as NormalizedManeuver[],
				speedLimits: Array.isArray(speedLimits) && speedLimits.length === coords.length - 1 ? speedLimits : undefined,
				incidents: listOf(incidents, item => typeof item.id === "string" && typeof item.description === "string" && isNumber(item.index)),
				closures: listOf(closures, item => isNumber(item.start) && isNumber(item.end)),
			},
		};
	} catch { return null; }
}

const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];

/**
 * What is left of the saved route from where the car is, or null when it is for another trip or the car is not beside it. It starts at the
 * car, as any new route does. It is marked `offline`, so that a live one takes its place as soon as there is signal.
 */
export function pickUpRoute(saved: SavedRoute, trip: { coords: Point; stops: TripStop[] }, pos: Point, headingDeg: number): NormalizedRoute | null {
	// Stops reached since it was saved are gone from the trip, always from the front.
	const reached = saved.stops.length - trip.stops.length;
	if (!same(saved.end, trip.coords) || reached < 0 || !trip.stops.every((stop, index) => same(stop.coords, saved.stops[reached + index]))) return null;
	const { coords, maneuvers, speedLimits, incidents, closures } = saved.route;
	const cumulative = cumulativeMeters(coords);
	const last = coords.length - 1;
	// Only the leg being driven: the way back from a stop often runs along the way there.
	const vertexOf = (index: number, otherwise: number) => maneuvers[stopArrivalStep(maneuvers, trip.stops.length, index) ?? -1]?.begin_shape_index ?? otherwise;
	const from = vertexOf(-1, 0), to = trip.stops.length ? vertexOf(0, last) : last;
	let at = -1, best = Infinity;
	for (let i = from; i < to; i++) {
		const { offsetM } = locateOnRoute([coords[i], coords[i + 1]], [cumulative[i], cumulative[i + 1]], pos);
		if (offsetM > NEAR_M || offsetM >= best) continue;
		const against = Math.abs(((bearingBetween(coords[i], coords[i + 1]) - headingDeg + 540) % 360) - 180) > 100;
		const score = offsetM + (against ? AGAINST_M : 0);
		if (score < best) { at = i; best = score; }
	}
	if (at < 0) return null;

	const step = maneuvers.reduce((found, item, index) => item.begin_shape_index <= at ? index : found, 0);
	const start = cumulative[maneuvers[step].begin_shape_index], end = cumulative[maneuvers[step + 1]?.begin_shape_index ?? last];
	const left = end > start ? Math.min(1, (end - cumulative[at]) / (end - start)) : 1;
	return {
		coords: coords.slice(at),
		maneuvers: maneuvers.slice(step).map((item, index) => index
			? { ...item, begin_shape_index: item.begin_shape_index - at }
			: { ...item, begin_shape_index: 0, length: item.length * left, time: item.time * left }),
		speedLimits: speedLimits?.slice(at),
		incidents: incidents?.filter(item => (item.end ?? item.index) > at).map(item => ({ ...item, index: Math.max(0, item.index - at), ...(item.end == null ? {} : { end: item.end - at }) })),
		closures: closures?.filter(item => item.end > at).map(item => ({ start: Math.max(0, item.start - at), end: item.end - at })),
		offline: true,
	};
}
