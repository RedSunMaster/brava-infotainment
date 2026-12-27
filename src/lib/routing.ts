import { getValhallaRoute, getValhallaRoutes } from "./valhalla";
import { getMapboxRoute, getMapboxRoutes } from "./mapboxDirections";
import { onlyOffline, worthTryingOffline } from "./offlineMaps";
import { withRoundaboutExits } from "./roundabouts";
import type { RoutingProvider } from "../constants";

export interface NormalizedManeuver {
	instruction: string;
	length: number;
	time: number;
	begin_shape_index: number;
	type: number | string;
	modifier?: string;
	/** For a roundabout: how far round it the exit is, in degrees from the way in, so 180 is straight on and (driving on the left) less is to the left. */
	exitDegrees?: number;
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
			throw worthTryingOffline(offlineError) ? error : onlyOffline(offlineError);
		}
	}
}

export async function getRoutes(origin: [number, number], dest: [number, number], provider: RoutingProvider, stops: [number, number][] = [], target?: [number, number], options?: RouteOptions): Promise<NormalizedRoute[]> {
	const offline = async () => (await getValhallaRoutes(origin, dest, stops, { headingDeg: options?.headingDeg, avoid: options?.avoid, alternates: 2 })).map(withRoundaboutExits);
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
	const offline = async () => withRoundaboutExits(await getValhallaRoute(origin, dest, stops, { headingDeg: options?.headingDeg, avoid: options?.avoid }));
	return provider === "mapbox" ? withOfflineFallback(() => getMapboxRoute(origin, dest, stops, target, options), offline) : offline();
}
