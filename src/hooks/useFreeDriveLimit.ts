import { useCallback, useEffect, useRef, useState } from "react";
import type { LimitValue } from "../lib/speedSigns";
import { addTracePoint, currentFreeLimit, limitFromMatching, matchingUrl, shouldQuery, type FreeLimit, type LastQuery, type Point, type TracePoint } from "../lib/freeDriveLimit";

const sameLimit = (a: LimitValue, b: LimitValue) => a === b || (!!a && !!b && a.kind === b.kind && (a.kind === "none" || (b.kind === "limit" && a.speed === b.speed && a.unit === b.unit)));

/**
 * The speed limit of the road under the car when no route says what it is. Feed it every real GPS
 * fix; it only asks the map server while `enabled` (online, a real fix, not on a route). Fails quietly:
 * no answer means no limit sign.
 */
export function useFreeDriveLimit(enabled: boolean, token: string | undefined): { limit: LimitValue; recordFix: (pos: Point) => void } {
	const [limit, setLimit] = useState<LimitValue>(null);
	const trace = useRef<TracePoint[]>([]);
	const lastQuery = useRef<LastQuery | null>(null);
	const result = useRef<FreeLimit | null>(null);
	const inFlight = useRef<AbortController | null>(null);
	const enabledRef = useRef(enabled);
	enabledRef.current = enabled;

	const publish = useCallback((pos: Point, now: number) => {
		const next = enabledRef.current ? currentFreeLimit(result.current, pos, now) : null;
		setLimit(current => sameLimit(current, next) ? current : next);
	}, []);

	const recordFix = useCallback((pos: Point) => {
		const now = Date.now();
		trace.current = addTracePoint(trace.current, pos, now);
		publish(pos, now);
		if (!enabledRef.current || !token || inFlight.current || !shouldQuery(trace.current, lastQuery.current, now)) return;
		const points = trace.current;
		const asked = points[points.length - 1];
		lastQuery.current = { pos: asked.pos, t: now };
		const controller = new AbortController();
		inFlight.current = controller;
		fetch(matchingUrl(points, token), { signal: controller.signal })
			.then(response => response.json())
			// A clear "not sure" replaces the old answer: the car may have turned onto another road.
			.then(body => { result.current = { limit: limitFromMatching(body), pos: asked.pos, t: Date.now() }; })
			.catch(() => { /* Offline or busy: the last answer runs out on its own. */ })
			.finally(() => { if (inFlight.current === controller) inFlight.current = null; publish(trace.current[trace.current.length - 1]?.pos ?? asked.pos, Date.now()); });
	}, [token, publish]);

	useEffect(() => {
		if (enabled) return;
		inFlight.current?.abort();
		inFlight.current = null;
		result.current = null;
		lastQuery.current = null;
		setLimit(null);
	}, [enabled]);
	useEffect(() => () => inFlight.current?.abort(), []);

	return { limit, recordFix };
}
