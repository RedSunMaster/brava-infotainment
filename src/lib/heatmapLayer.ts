import type mapboxgl from "mapbox-gl";
import { cellCenter } from "./exploration";

/** Travel heat map setting key, per profile on the car and persisted on the phone. */
export const HEATMAP_KEY = "brava-show-heatmap";
export const HEATMAP_SOURCE_ID = "brava-heatmap-source";
export const HEATMAP_LAYER_ID = "brava-heat-roads";
/** An earlier version drew this as a density heat map layer; it is removed if still present. */
const OLD_LAYER_ID = "brava-heatmap";

export type HeatmapGeoJson = GeoJSON.FeatureCollection<GeoJSON.Point, { w: number }>;

/** A road driven this many times (or more than most of your roads) is drawn fully hot. */
const MIN_HOT_PASSES = 8;

/**
 * How hot a cell is, 0 (coldest, driven once) to 1 (hottest, one of your most regular routes). Uses the cell's own pass
 * count on a log scale against your busier roads (the 95th percentile, and at least MIN_HOT_PASSES), so a few extreme
 * roads such as the driveway do not wash everything else out to blue.
 */
export function heatScale(counts: readonly number[]): (count: number) => number {
	const sorted = counts.filter(count => count > 0).sort((a, b) => a - b);
	const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 1;
	const hot = Math.max(MIN_HOT_PASSES, p95);
	const denominator = Math.log(hot);
	return count => Math.max(0, Math.min(1, Math.log(Math.max(1, count)) / denominator));
}

/**
 * Turns per-cell travel counts into points, each carrying its own heat (`w`), for the layer below to colour directly.
 * Falls back to explored cells (all cold) if no pass counts have been recorded yet.
 */
export function buildHeatmapGeoJson(heat: ReadonlyMap<number, number>, fallbackCells?: ReadonlySet<number>): HeatmapGeoJson {
	const features: GeoJSON.Feature<GeoJSON.Point, { w: number }>[] = [];
	if (heat.size > 0) {
		const scale = heatScale([...heat.values()]);
		for (const [key, count] of heat) {
			if (count <= 0) continue;
			features.push({ type: "Feature", geometry: { type: "Point", coordinates: cellCenter(key) }, properties: { w: Math.round(scale(count) * 1000) / 1000 } });
		}
	} else if (fallbackCells && fallbackCells.size > 0) {
		for (const key of fallbackCells) {
			features.push({ type: "Feature", geometry: { type: "Point", coordinates: cellCenter(key) }, properties: { w: 0 } });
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
		for (const id of [HEATMAP_LAYER_ID, OLD_LAYER_ID]) if (map.getLayer(id)) map.removeLayer(id);
		if (map.getSource(HEATMAP_SOURCE_ID)) map.removeSource(HEATMAP_SOURCE_ID);
	} catch { /* Map already disposed or style mid-swap. */ }
}

/** Adds, updates or removes the travel heat layer: dots on each driven road cell, coloured blue (driven once) to red (driven most). */
export function applyHeatmapLayer(map: mapboxgl.Map, data: HeatmapGeoJson, visible: boolean): void {
	if (!visible) {
		removeHeatmapLayer(map);
		return;
	}
	if (!map.isStyleLoaded()) return;
	try { if (map.getLayer(OLD_LAYER_ID)) map.removeLayer(OLD_LAYER_ID); } catch { /* Not there. */ }
	const existing = map.getSource(HEATMAP_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
	if (existing) existing.setData(data);
	else map.addSource(HEATMAP_SOURCE_ID, { type: "geojson", data });
	if (!map.getLayer(HEATMAP_LAYER_ID)) {
		map.addLayer({
			id: HEATMAP_LAYER_ID,
			type: "circle",
			source: HEATMAP_SOURCE_ID,
			slot: "middle",
			layout: { "circle-sort-key": ["get", "w"] },
			paint: {
				// About one cell (28 m) across, with a floor so roads stay visible and joined when zoomed out.
				"circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 8, 2, 12, 3, 14, 4.5, 16, 12, 18, 46],
				"circle-blur": 0.6,
				"circle-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.75, 12, 0.88, 17, 0.8],
				"circle-pitch-alignment": "map",
				"circle-pitch-scale": "map",
				"circle-emissive-strength": 1,
				"circle-color": [
					"interpolate", ["linear"], ["get", "w"],
					0, "#2563eb",
					0.2, "#06b6d4",
					0.4, "#22c55e",
					0.6, "#facc15",
					0.8, "#f97316",
					1, "#ef4444",
				],
			},
		});
	}
}
