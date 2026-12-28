import { useEffect, useRef } from "react";
import type mapboxgl from "mapbox-gl";
import type { HeatmapGeoJson } from "../lib/heatmapLayer";
import type { MapLook } from "../lib/mapLooks";
import { carNow, setDrivenBefore, showTrail, trail } from "../looks/lookData";
import { lookStyle } from "../looks/styles";

/** About as often as the end of a trail has to move for the car to cover the gap. */
const EVERY_MS = 125;
const TRY_AGAIN_MS = 3_000;

/**
 * Keeps the drive for the map styles that draw it (see looks/lookData.ts): the trail behind the car always, whichever style is on, and the
 * roads driven before when a style is picked and whenever the saved trips change. Nothing is touched on the map while the car is still.
 */
export function useLookLive(mapRef: React.RefObject<mapboxgl.Map | null>, look: MapLook, wet: number, trips: unknown, drivenRoads: () => HeatmapGeoJson | null) {
	const lookNow = useRef(look);
	lookNow.current = look;
	carNow.wet = wet;
	useEffect(() => {
		// Another driver's trail and roads are not this one's.
		trail.clear();
		const timer = window.setInterval(() => {
			const map = mapRef.current;
			if (!map || !carNow.pos || carNow.speedMs <= 0.5) return;
			trail.add(carNow.pos, carNow.speedMs, carNow.wet);
			try { showTrail(map); lookStyle(lookNow.current)?.live?.(map); } catch { /* The map is between styles. */ }
		}, EVERY_MS);
		return () => { window.clearInterval(timer); trail.clear(); setDrivenBefore(null, null); carNow.pos = null; };
	}, [mapRef]);
	useEffect(() => {
		if (look !== "ink" && look !== "stars") return;
		let timer = 0;
		const get = () => {
			const roads = drivenRoads();
			if (roads) setDrivenBefore(mapRef.current, roads); else timer = window.setTimeout(get, TRY_AGAIN_MS);
		};
		// Not in the way of the style going on.
		timer = window.setTimeout(get, 300);
		return () => window.clearTimeout(timer);
	}, [mapRef, look, trips, drivenRoads]);
}
