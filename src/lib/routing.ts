import { getValhallaRoute, getValhallaRoutes, snapToRoadValhalla } from "./valhalla";
import { getMapboxRoute, getMapboxRoutes, snapToRoadMapbox } from "./mapboxDirections";
import { worthTryingOffline } from "./offlineMaps";
import type { RoutingProvider } from "../constants";

export interface NormalizedManeuver {
	instruction: string;
	length: number;
	time: number;
	begin_shape_index: number;
	type: number | string;
	modifier?: string;
	lanes?: { indications: string[]; valid: boolean; active?: boolean; valid_indication?: string }[];
	junctions?: { distance: number; url: string }[];
}

export interface NormalizedRoute {
	coords: [number, number][];
	maneuvers: NormalizedManeuver[];
	congestion?: string[];
	speedLimits?: ({ speed?: number; unit?: string; unknown?: boolean; none?: boolean } | null)[];
	incidents?: { id: string; description: string; index: number; end?: number }[];
	trafficDelaySeconds?: number;
	/** Travel time of each leg (one per waypoint), when the provider reports it. */
	legSeconds?: number[];
	closures?: { start: number; end: number }[];
	/** Worked out on this computer from the offline maps (no live traffic, closures or speed limits). */
	offline?: boolean;
}

export type RoutePreference = "toll" | "ferry" | "unpaved";
/** `headingDeg` is the way the car is facing: a route from where it is now then sets off that way, not back the way it came. */
export interface RouteOptions { avoid?: RoutePreference[]; speedMs?: number; headingDeg?: number }

/**
 * Mapbox first (it knows the traffic); when it cannot be reached, the offline routing on this computer, if it has been set up
 * (Settings, System). If offline routing fails too, Mapbox's own error is the one reported, since that is the usual problem.
 */
async function withOfflineFallback<T>(online: () => Promise<T>, offline: () => Promise<T>): Promise<T> {
	try { return await online(); } catch (error) {
		if (!worthTryingOffline(error)) throw error;
		try { return await offline(); } catch (offlineError) {
			throw worthTryingOffline(offlineError) ? error : offlineError;
		}
	}
}

export async function getRoutes(origin: [number, number], dest: [number, number], provider: RoutingProvider, stops: [number, number][] = [], target?: [number, number], options?: RouteOptions): Promise<NormalizedRoute[]> {
	const offline = () => getValhallaRoutes(origin, dest, stops, { headingDeg: options?.headingDeg, avoid: options?.avoid, alternates: 2 });
	return provider === "mapbox" ? withOfflineFallback(() => getMapboxRoutes(origin, dest, stops, true, target, options), offline) : offline();
}

export async function getRoute(
	origin: [number, number],
	dest: [number, number],
	provider: RoutingProvider,
	stops: [number, number][] = [],
	target?: [number, number],
	options?: RouteOptions,
): Promise<NormalizedRoute> {
	const offline = () => getValhallaRoute(origin, dest, stops, { headingDeg: options?.headingDeg, avoid: options?.avoid });
	return provider === "mapbox" ? withOfflineFallback(() => getMapboxRoute(origin, dest, stops, target, options), offline) : offline();
}

export async function snapToRoad(
	trail: [number, number][],
	provider: RoutingProvider,
): Promise<[number, number]> {
	// Each already falls back to the last GPS position when it cannot snap, so offline is tried only for Mapbox's failures to
	// connect, which it reports the same way: try offline only when Mapbox gave the trail back unchanged.
	if (provider !== "mapbox") return snapToRoadValhalla(trail);
	const last = trail[trail.length - 1];
	const snapped = await snapToRoadMapbox(trail);
	return snapped === last ? snapToRoadValhalla(trail) : snapped;
}
