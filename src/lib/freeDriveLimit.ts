import { limitAt, type LimitValue, type RouteSpeedLimit } from "./speedSigns";

/**
 * The posted speed limit while driving without a route. The last few hundred metres of GPS are
 * matched to the road network (Mapbox Map Matching, `annotations=maxspeed`) and the limit of the
 * road under the car is read off the end of the match. As with the route's limits, a wrong sign
 * is worse than none: an unsure match, an ambiguous last point, or an old answer shows nothing.
 */

export type Point = [number, number];
export interface TracePoint { pos: Point; t: number }

/** Keep a point only once the car has moved this far from the last one kept. */
export const TRACE_SPACING_M = 20;
/** How much of the recent drive is sent to be matched. */
export const TRACE_MAX_POINTS = 12;
export const TRACE_MAX_AGE_MS = 90_000;
/** Too few points cannot tell parallel roads apart. */
export const TRACE_MIN_POINTS = 4;
/** Ask again after this much driving, but never more often than every QUERY_MIN_INTERVAL_MS. */
export const QUERY_EVERY_M = 150;
export const QUERY_MIN_INTERVAL_MS = 6_000;
/** An answer is dropped once the car has gone this far or this long past where it was asked. */
export const RESULT_MAX_M = 400;
export const RESULT_MAX_AGE_MS = 45_000;
export const MIN_CONFIDENCE = 0.3;
/** GPS points are trusted to be within this many metres of the road. */
export const MATCH_RADIUS_M = 25;

export function metresBetween(a: Point, b: Point): number {
	const rad = Math.PI / 180;
	const dLat = (b[1] - a[1]) * rad;
	const dLng = (b[0] - a[0]) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
	return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Adds a fix to the trace, keeping points spaced out and only the recent drive. Returns the new trace. */
export function addTracePoint(trace: TracePoint[], pos: Point, t: number): TracePoint[] {
	if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) return trace;
	const fresh = trace.filter(point => t - point.t <= TRACE_MAX_AGE_MS);
	const last = fresh[fresh.length - 1];
	if (last && metresBetween(last.pos, pos) < TRACE_SPACING_M) return fresh;
	return [...fresh, { pos, t }].slice(-TRACE_MAX_POINTS);
}

export interface LastQuery { pos: Point; t: number }

/** Whether the trace is worth matching now. */
export function shouldQuery(trace: TracePoint[], last: LastQuery | null, now: number): boolean {
	if (trace.length < TRACE_MIN_POINTS) return false;
	if (!last) return true;
	if (now - last.t < QUERY_MIN_INTERVAL_MS) return false;
	return metresBetween(last.pos, trace[trace.length - 1].pos) >= QUERY_EVERY_M || now - last.t >= RESULT_MAX_AGE_MS;
}

export function matchingUrl(trace: TracePoint[], token: string): string {
	const coords = trace.map(point => `${point.pos[0].toFixed(6)},${point.pos[1].toFixed(6)}`).join(";");
	const radiuses = trace.map(() => MATCH_RADIUS_M).join(";");
	return `https://api.mapbox.com/matching/v5/mapbox/driving/${coords}` +
		`?annotations=maxspeed&overview=full&geometries=polyline6&tidy=false&radiuses=${radiuses}` +
		`&access_token=${encodeURIComponent(token)}`;
}

interface MatchingResponse {
	code?: string;
	matchings?: { confidence?: number; legs?: { annotation?: { maxspeed?: (RouteSpeedLimit | null)[] } }[] }[];
	tracepoints?: ({ matchings_index?: number; alternatives_count?: number } | null)[];
}

/** The limit of the road at the end of the trace, or null when the match cannot be trusted. */
export function limitFromMatching(response: unknown): LimitValue {
	const body = response as MatchingResponse | null;
	if (!body || body.code !== "Ok" || !Array.isArray(body.matchings) || !Array.isArray(body.tracepoints)) return null;
	const end = body.tracepoints[body.tracepoints.length - 1];
	// The car's own position was thrown out, or could be on more than one road.
	if (!end || typeof end.matchings_index !== "number" || (end.alternatives_count ?? 0) > 0) return null;
	const matching = body.matchings[end.matchings_index];
	if (!matching || typeof matching.confidence !== "number" || matching.confidence < MIN_CONFIDENCE) return null;
	const legs = matching.legs ?? [];
	const limits = legs[legs.length - 1]?.annotation?.maxspeed;
	if (!limits?.length) return null;
	return limitAt([limits[limits.length - 1]], 0, true);
}

export interface FreeLimit { limit: LimitValue; pos: Point; t: number }

/** The answer still applies where the car is now. */
export function currentFreeLimit(result: FreeLimit | null, pos: Point, now: number): LimitValue {
	if (!result) return null;
	if (now - result.t > RESULT_MAX_AGE_MS) return null;
	if (metresBetween(result.pos, pos) > RESULT_MAX_M) return null;
	return result.limit;
}
