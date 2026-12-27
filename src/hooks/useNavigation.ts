import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import type { NormalizedManeuver } from "../lib/routing";
import type { RoutingProvider } from "../constants";
import { isRoundabout } from "../lib/roundabouts";
import { lastOpenSegment, locateOnRoute, nextWrongWay, OFF_TRACK_ENTER_M, RouteProgress, routeCache, WRONG_WAY_FIXES, WRONG_WAY_REROUTE_FIXES, type RouteBounds } from "../lib/routeLocate";

const OFF_ROUTE_THRESHOLD_M = 50;
/** How long to wait before asking for a new route again: the first is also the wait after one that worked, the rest after 2, 3 and more failures in a row. */
const REROUTE_WAITS_MS = [8_000, 20_000, 40_000, 60_000];
/** This close before a manoeuvre the car has reached it: the instruction changes at the junction, not once past it. */
const REACHED_M = 5;
/** ...except a roundabout, which stays up this far into it: the driver is still counting exits. */
const IN_ROUNDABOUT_M = 25;
/** The first fix after a gap may put the car back before a manoeuvre the estimate had already driven past, if it is at least this far before it. */
const OVERSHOT_M = 30;

/** What the app is told when it is asked for a new route. */
export interface OffRoute {
	/** The first time since the car left the route. Later ones are retries, or the new route did not fit either: nothing to say aloud again. */
	first: boolean;
}

function haversineMeters(
	[lon1, lat1]: [number, number],
	[lon2, lat2]: [number, number],
): number {
	const R = 6_371_000;
	const φ1 = (lat1 * Math.PI) / 180;
	const φ2 = (lat2 * Math.PI) / 180;
	const Δφ = ((lat2 - lat1) * Math.PI) / 180;
	const Δλ = ((lon2 - lon1) * Math.PI) / 180;
	const a =
		Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
	return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findClosestRoutePoint(
	pos: [number, number],
	coords: [number, number][],
): { index: number; distanceM: number } {
	let minDist = Infinity;
	let minIndex = 0;
	let routeDistance = Infinity;
	for (let i = 0; i < coords.length; i++) {
		const d = haversineMeters(pos, coords[i]);
		if (d < minDist) {
			minDist = d;
			minIndex = i;
		}
		const end = coords[i + 1];
		if (!end) continue;
		const start = coords[i];
		const scale = Math.cos(pos[1] * Math.PI / 180);
		const dx = (end[0] - start[0]) * scale;
		const dy = end[1] - start[1];
		const lengthSquared = dx * dx + dy * dy;
		const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
			((pos[0] - start[0]) * scale * dx + (pos[1] - start[1]) * dy) / lengthSquared));
		routeDistance = Math.min(routeDistance, haversineMeters(pos, [
			start[0] + (end[0] - start[0]) * t,
			start[1] + (end[1] - start[1]) * t,
		]));
	}
	return { index: minIndex, distanceM: coords.length > 1 ? routeDistance : minDist };
}

export function useNavigation(
	mapRef: React.RefObject<mapboxgl.Map | null>,
	maneuversRef: React.RefObject<NormalizedManeuver[]>,
	coordsRef: React.RefObject<[number, number][]>,
	simIndexRef: React.RefObject<number>,
	/** Asked for a new route. Answer false (or reject) when none could be had: the next try then waits longer. */
	onOffRoute?: (event: OffRoute) => void | boolean | Promise<void | boolean>,
	routeBounds?: () => RouteBounds,
) {
	const currentStepRef = useRef(0);
	const lastOffRouteTime = useRef<number>(0);
	const failedReroutes = useRef(0);
	/** Off the route, from the first request for a new one until the car is seen on a route again. */
	const awayRef = useRef(false);
	// Where on the route the car last was: later searches look near it first, so an out-and-back or looping route cannot jump ahead.
	const lastSegmentRef = useRef(0);
	const progress = useRef(new RouteProgress()).current;
	const wrongWayRef = useRef(0);
	const distancesFor = useRef(routeCache()).current;

	// Always-fresh ref so the callback never goes stale inside onPositionUpdate
	const onOffRouteRef = useRef(onOffRoute);
	onOffRouteRef.current = onOffRoute;

	const [currentStep, setCurrentStep] = useState(0);
	const [instruction, setInstruction] = useState("Set a destination to begin");
	const [distanceToNextM, setDistanceToNextM] = useState<number | null>(null); // ← new
	const [timeToNextS, setTimeToNextS] = useState<number | null>(null); // ← new
	const [rerouteFailed, setRerouteFailed] = useState(false);

	/** Counts the tries at a new route that failed in a row; `rerouteFailed` shows it on screen. */
	function countFailures(count: number) {
		if (failedReroutes.current === count) return;
		failedReroutes.current = count;
		setRerouteFailed(count > 0);
	}

	// Back in coverage: ask again at the next fix, instead of sitting out the rest of the wait.
	useEffect(() => {
		const retry = () => { if (failedReroutes.current > 0) lastOffRouteTime.current = 0; };
		window.addEventListener("online", retry);
		return () => window.removeEventListener("online", retry);
	}, []);

	async function requestReroute() {
		lastOffRouteTime.current = Date.now();
		const first = !awayRef.current;
		awayRef.current = true;
		let found: void | boolean = false;
		try { found = await onOffRouteRef.current?.({ first }); } catch { /* Counted as a failure below. */ }
		countFailures(found === false ? failedReroutes.current + 1 : 0);
		// Wait from when the new route arrives, too: over a slow connection the request alone can take as long as the whole wait.
		lastOffRouteTime.current = Date.now();
	}

	async function onPositionUpdate(
		rawPos: [number, number],
		bearing: number,
		speedMs: number,
		provider: RoutingProvider,
		/** Exactly on the route already (simulated, or estimated while GPS is lost), so there is no noise to take out. */
		trusted = false,
	) {
		// Everything here comes from the position and the route line alone. Asking the network where the car is once a second meant
		// guidance stood still whenever the answer took longer than the next fix.
		const now = Date.now();
		const route = coordsRef.current;
		if (!route.length) return;
		const cumulative = distancesFor(route);
		const { legEnd, from } = routeBounds?.() ?? {};
		const seen = locateOnRoute(route, cumulative, rawPos, from ?? lastSegmentRef.current, speedMs, bearing, legEnd);
		// Estimates have moved the last known place on.
		if (from != null) lastSegmentRef.current = seen.segment;
		// Turned round, the car is still right on the line, but it needs a new route all the same.
		wrongWayRef.current = nextWrongWay(wrongWayRef.current, route, seen, bearing, speedMs);
		const wrongWay = wrongWayRef.current >= WRONG_WAY_REROUTE_FIXES;
		// Only the part of the route the car can be on: past a stop it skipped, it is on the later road but still needs a new route.
		const open = route.slice(0, lastOpenSegment(route, cumulative, rawPos, lastSegmentRef.current, legEnd) + 2);
		if (speedMs > 1) {
			const offsetM = findClosestRoutePoint(rawPos, open).distanceM;
			if (wrongWay || offsetM > OFF_ROUTE_THRESHOLD_M) {
				progress.lose();
				const wait = REROUTE_WAITS_MS[Math.min(Math.max(0, failedReroutes.current - 1), REROUTE_WAITS_MS.length - 1)];
				if (now - lastOffRouteTime.current > wait) void requestReroute();
				return;
			}
			// Well back on the route, not hovering at the edge of it. (An estimate is always on the route, so it says nothing about this.)
			if (!trusted && wrongWayRef.current === 0 && offsetM <= OFF_TRACK_ENTER_M) {
				awayRef.current = false;
				countFailures(0);
			}
		}
		if (wrongWayRef.current >= WRONG_WAY_FIXES) { progress.lose(); return; }

		const along = trusted || from != null ? progress.place(seen.along, now) : progress.fix(seen.along, speedMs, now);
		// A place that is still in doubt must not become where the next search starts.
		if (!progress.doubted) lastSegmentRef.current = seen.segment;
		const closestIndex = seen.t >= 0.5 ? Math.min(route.length - 1, seen.segment + 1) : seen.segment;
		const startOf = (index: number) => cumulative[Math.min(maneuversRef.current[index].begin_shape_index, route.length - 1)];

		// Advance past every maneuver we have reached first, so the distance and time below
		// describe the maneuver that is now ahead. Measuring first and advancing afterwards
		// published the finished maneuver's 0 m against the next instruction for a moment,
		// which flashed "0 m" on screen and made the voice announce it, then announce it again.
		// By distance, not by the nearest vertex: on a straight road that is reached half a segment, sometimes hundreds of metres, too early.
		const reached = (index: number) => {
			if (!isRoundabout(maneuversRef.current[index].type)) return along >= startOf(index) - REACHED_M;
			const after = maneuversRef.current[index + 1] ? startOf(index + 1) : cumulative[route.length - 1];
			return along >= startOf(index) + Math.min(IN_ROUNDABOUT_M, (after - startOf(index)) / 2);
		};
		let step = currentStepRef.current;
		// The estimate during a gap can run ahead of a car that slowed down: bring back the turn it still has to make. At no other time does guidance go back.
		if (from != null) while (step > 0 && maneuversRef.current[step] && along < startOf(step) - OVERSHOT_M) step--;
		while (maneuversRef.current[step + 1] && reached(step + 1)) step++;
		const changed = step !== currentStepRef.current;
		currentStepRef.current = step;

		// ── Remaining distance + time to next maneuver ────────────────────────────
		const currentManeuver = maneuversRef.current[step];
		const nextManeuver = maneuversRef.current[step + 1];

		// Measured from the exact spot on the road, not the nearest vertex, so the countdown runs smoothly.
		const remainingM = Math.max(0, (nextManeuver ? startOf(step + 1) : cumulative[route.length - 1]) - along);
		setDistanceToNextM(remainingM);

		// Time estimate: use live speed when moving, fall back to step's avg pace
		if (currentManeuver?.length && currentManeuver?.time) {
			const avgSpeedMs = (currentManeuver.length * 1000) / currentManeuver.time;
			setTimeToNextS(remainingM / Math.max(avgSpeedMs, 1));
		} else {
			setTimeToNextS(null);
		}

		// Keep simIndexRef in sync so trimRoute always trims the right segment.
		simIndexRef.current = closestIndex;

		if (changed) {
			setCurrentStep(step);
			setInstruction(maneuversRef.current[step]?.instruction ?? "Arrived!");
		}
	}

	function resetNavigation() {
		currentStepRef.current = 0;
		progress.lose();
		// Not the time of the last reroute: a new line that still starts far from the car would otherwise be replaced again at every fix.
		lastSegmentRef.current = 0;
		wrongWayRef.current = 0;
		countFailures(0);
		setCurrentStep(0);
		setDistanceToNextM(null); // ← reset
		setTimeToNextS(null); // ← reset
		setInstruction("Set a destination to begin");
	}

	return {
		currentStep,
		instruction,
		setInstruction,
		onPositionUpdate,
		resetNavigation,
		distanceToNextM, // ← new
		timeToNextS, // ← new
		/** The car is off the route and the last try at a new one failed; false again once one arrives or the car is back on the route. */
		rerouteFailed,
	};
}
