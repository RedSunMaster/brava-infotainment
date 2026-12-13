import type mapboxgl from "mapbox-gl";
import { cellCenter } from "./exploration";

/** Travel heat map setting key, per profile on the car and persisted on the phone. */
export const HEATMAP_KEY = "brava-show-heatmap";
export const HEATMAP_SOURCE_ID = "brava-heatmap-source";
export const HEATMAP_LAYER_ID = "brava-heatmap";

export type HeatmapGeoJson = GeoJSON.FeatureCollection<GeoJSON.Point, { w: number }>;

/**
 * Turns per-cell travel counts into a weighted GeoJSON point cloud for Mapbox's heatmap layer.
 * Uses a logarithmic scale so roads driven once stay visible while daily routes glow hot.
 * Falls back to explored cells (at low weight) if no pass counts have been recorded yet.
 */
export function buildHeatmapGeoJson(heat: ReadonlyMap<number, number>, fallbackCells?: ReadonlySet<number>): HeatmapGeoJson {
	const features: GeoJSON.Feature<GeoJSON.Point, { w: number }>[] = [];
	if (heat.size > 0) {
		let maxCount = 1;
		for (const count of heat.values()) if (count > maxCount) maxCount = count;
		const denom = Math.log1p(Math.max(10, maxCount));
		for (const [key, count] of heat) {
			if (count <= 0) continue;
			const w = Math.min(1, Math.max(0.15, Math.log1p(count) / denom));
			features.push({ type: "Feature", geometry: { type: "Point", coordinates: cellCenter(key) }, properties: { w } });
		}
	} else if (fallbackCells && fallbackCells.size > 0) {
		for (const key of fallbackCells) {
			features.push({ type: "Feature", geometry: { type: "Point", coordinates: cellCenter(key) }, properties: { w: 0.25 } });
		}
	}
	return { type: "FeatureCollection", features };
}

/** Bounding box [minLng, minLat, maxLng, maxLat] of the heat map points, or null when empty. */
export function heatmapBounds(heat: ReadonlyMap<number, number>, fallbackCells?: ReadonlySet<number>): [number, number, number, number] | null {
	const keys = heat.size > 0 ? heat.keys() : fallbackCells?.values();
	if (!keys) return null;
	let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
	let any = false;
	for (const key of keys) {
		const [lng, lat] = cellCenter(key);
		if (lng < minLng) minLng = lng;
		if (lat < minLat) minLat = lat;
		if (lng > maxLng) maxLng = lng;
		if (lat > maxLat) maxLat = lat;
		any = true;
	}
	return any ? [minLng, minLat, maxLng, maxLat] : null;
}

export function removeHeatmapLayer(map: mapboxgl.Map): void {
	try {
		if (map.getLayer(HEATMAP_LAYER_ID)) map.removeLayer(HEATMAP_LAYER_ID);
		if (map.getSource(HEATMAP_SOURCE_ID)) map.removeSource(HEATMAP_SOURCE_ID);
	} catch { /* Map already disposed or style mid-swap. */ }
}

/** Adds, updates or removes the native Mapbox GL travel heat map layer. */
export function applyHeatmapLayer(map: mapboxgl.Map, data: HeatmapGeoJson, visible: boolean): void {
	if (!visible) {
		removeHeatmapLayer(map);
		return;
	}
	if (!map.isStyleLoaded()) return;
	const existing = map.getSource(HEATMAP_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
	if (existing) {
		existing.setData(data);
	} else {
		map.addSource(HEATMAP_SOURCE_ID, { type: "geojson", data });
	}
	if (!map.getLayer(HEATMAP_LAYER_ID)) {
		map.addLayer({
			id: HEATMAP_LAYER_ID,
			type: "heatmap",
			source: HEATMAP_SOURCE_ID,
			slot: "middle",
			paint: {
				"heatmap-weight": ["get", "w"],
				"heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 5, 0.65, 10, 1.05, 14, 1.45, 18, 1.8],
				"heatmap-radius": ["interpolate", ["linear"], ["zoom"], 5, 4, 9, 7, 12, 12, 15, 20, 18, 32],
				"heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 4, 0.65, 12, 0.82, 17, 0.72],
				"heatmap-color": [
					"interpolate",
					["linear"],
					["heatmap-density"],
					0, "rgba(0, 0, 0, 0)",
					0.12, "rgba(56, 189, 248, 0.48)",
					0.32, "rgba(34, 211, 238, 0.72)",
					0.55, "rgba(250, 204, 21, 0.85)",
					0.78, "rgba(249, 115, 22, 0.92)",
					1, "rgba(239, 68, 68, 0.98)",
				],
			},
		});
	}
}
