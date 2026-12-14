import type mapboxgl from "mapbox-gl";
import { cellKey, distanceM, toCellSpace, type LngLat } from "./exploration";

/** Travel heat map setting key, per profile on the car and persisted on the phone. */
export const HEATMAP_KEY = "brava-show-heatmap";
export const HEATMAP_SOURCE_ID = "brava-heatmap-source";
export const HEATMAP_LAYER_ID = "brava-heat-lines";
/** Earlier versions drew this as a density heat map, then as dots; those layers are removed if still present. */
const OLD_LAYER_IDS = ["brava-heatmap", "brava-heat-roads"];
/** The route being navigated stays on top of the heat. */
const ABOVE_LAYER_IDS = ["route-alternatives", "route-casing", "route"];

export type HeatmapGeoJson = GeoJSON.FeatureCollection<GeoJSON.LineString, { w: number }>;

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

/** Road lines are made of points this far apart, fine enough for the colour to change smoothly along them. */
const SPACING_M = 20;
/** A point this close to a line already drawn is the same road. */
const SAME_ROAD_M = 28;
/** A drive can come back along its own road, but its last points are not "already drawn" until it is this far past them. */
const OWN_TAIL_POINTS = 5;
/** A longer gap (lost reception) is not joined: the straight line across it is not a road that was driven. */
const GAP_M = 2_000;
/** Heat is averaged over this many points either side, so the colour blends instead of stepping. */
const BLEND_POINTS = 4;
/** Colour steps in the gradient; neighbouring points on the same step are one feature. */
const STEPS = 24;
/** Simplification of the lines sent to the phone. */
const SIMPLIFY_M = 4;

const cellOf = (pos: LngLat): [number, number] => { const [x, y] = toCellSpace(pos); return [Math.floor(x), Math.floor(y)]; };

/** Calls `each` for the cell under a position and the eight around it (GPS noise spreads one road over its neighbours). */
function around(pos: LngLat, each: (key: number) => void): void {
	const [x, y] = cellOf(pos);
	for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) each(cellKey(x + dx, y + dy));
}

/** A path with points added so none are further apart than SPACING_M, split where the gap is too long to be a road. */
function resample(points: readonly LngLat[]): LngLat[][] {
	const runs: LngLat[][] = [];
	let run: LngLat[] = [];
	for (const point of points) {
		const last = run[run.length - 1];
		if (last) {
			const length = distanceM(last, point);
			if (length > GAP_M) { runs.push(run); run = []; }
			else if (length < SPACING_M / 2) continue;
			else for (let i = 1, n = Math.ceil(length / SPACING_M); i < n; i++) run.push([last[0] + (point[0] - last[0]) * i / n, last[1] + (point[1] - last[1]) * i / n]);
		}
		run.push(point);
	}
	runs.push(run);
	return runs.filter(item => item.length > 1);
}

/**
 * The roads the trips went along, each drawn once however often it was driven. `tracks` are flat longitude, latitude,
 * seconds, and the earlier in the list a track is, the more its shape is the one kept.
 */
export function roadNetwork(tracks: readonly (readonly number[])[]): LngLat[][] {
	const lines: LngLat[][] = [];
	const drawn = new Map<number, LngLat[]>();
	const keep = (pos: LngLat) => {
		const key = cellKey(...cellOf(pos));
		const list = drawn.get(key);
		if (list) list.push(pos); else drawn.set(key, [pos]);
	};
	const nearest = (pos: LngLat): LngLat | null => {
		let found: LngLat | null = null, best = SAME_ROAD_M;
		around(pos, key => {
			for (const other of drawn.get(key) ?? []) { const d = distanceM(pos, other); if (d <= best) { best = d; found = other; } }
		});
		return found;
	};
	for (const track of tracks) {
		const points: LngLat[] = [];
		for (let i = 0; i + 1 < track.length; i += 3) if (Number.isFinite(track[i]) && Number.isFinite(track[i + 1])) points.push([track[i], track[i + 1]]);
		for (const path of resample(points)) {
			const tail: LngLat[] = [];
			let line: LngLat[] = [], before: LngLat | null = null;
			const finish = () => { if (line.length > 1) lines.push(line); line = []; };
			for (const point of path) {
				const join = nearest(point);
				if (join) {
					// Ends on the line already there, so junctions meet.
					if (line.length) { line.push(join); finish(); }
					before = join;
					if (tail.length) keep(tail.shift()!);
				} else {
					if (!line.length && before) line.push(before);
					line.push(point);
					tail.push(point);
					if (tail.length > OWN_TAIL_POINTS) keep(tail.shift()!);
				}
			}
			finish();
			tail.forEach(keep);
		}
	}
	return lines;
}

/** Drops points that are within SIMPLIFY_M of the straight line between their neighbours (Douglas-Peucker). */
function simplify(line: readonly LngLat[]): LngLat[] {
	const kept = new Set([0, line.length - 1]);
	const spans: [number, number][] = [[0, line.length - 1]];
	const east = 111_195 * Math.cos((line[0][1] * Math.PI) / 180), north = 111_195;
	while (spans.length) {
		const [from, to] = spans.pop()!;
		const bx = (line[to][0] - line[from][0]) * east, by = (line[to][1] - line[from][1]) * north;
		const length2 = bx * bx + by * by;
		let far = 0, at = -1;
		for (let i = from + 1; i < to; i++) {
			const px = (line[i][0] - line[from][0]) * east, py = (line[i][1] - line[from][1]) * north;
			const t = length2 ? Math.max(0, Math.min(1, (px * bx + py * by) / length2)) : 0;
			const d = Math.hypot(px - bx * t, py - by * t);
			if (d > far) { far = d; at = i; }
		}
		if (far > SIMPLIFY_M) { kept.add(at); spans.push([from, at], [at, to]); }
	}
	return line.filter((_, i) => kept.has(i));
}

/** Road lines made small enough to send: simplified, then each as whole-number steps of 0.00001 degrees. */
export function encodeRoads(lines: readonly LngLat[][]): number[][] {
	return lines.map(line => {
		const out: number[] = [];
		let x = 0, y = 0;
		for (const [lng, lat] of simplify(line)) {
			const nx = Math.round(lng * 1e5), ny = Math.round(lat * 1e5);
			out.push(nx - x, ny - y);
			x = nx; y = ny;
		}
		return out;
	});
}

export function decodeRoads(data: unknown): LngLat[][] {
	if (!Array.isArray(data)) return [];
	const lines: LngLat[][] = [];
	for (const steps of data) {
		if (!Array.isArray(steps) || !steps.every(Number.isFinite)) continue;
		const line: LngLat[] = [];
		let x = 0, y = 0;
		for (let i = 0; i + 1 < steps.length; i += 2) { x += steps[i]; y += steps[i + 1]; line.push([x / 1e5, y / 1e5]); }
		if (line.length > 1) lines.push(line);
	}
	return lines;
}

/** Colours the road lines by how often the cells under them were driven, `w` going smoothly from 0 to 1 along each. */
export function heatLines(roads: readonly LngLat[][], heat: ReadonlyMap<number, number>): HeatmapGeoJson {
	const scale = heatScale([...heat.values()]);
	const features: HeatmapGeoJson["features"] = [];
	const add = (coordinates: LngLat[], step: number) => features.push({ type: "Feature", geometry: { type: "LineString", coordinates }, properties: { w: step / STEPS } });
	for (const road of roads) {
		for (const path of resample(road)) {
			const raw = path.map(point => {
				let count = 1;
				around(point, key => { count = Math.max(count, heat.get(key) ?? 0); });
				return scale(count);
			});
			const blended = raw.map((_, i) => {
				const near = raw.slice(Math.max(0, i - BLEND_POINTS), i + BLEND_POINTS + 1);
				return near.reduce((sum, w) => sum + w, 0) / near.length;
			});
			let line = [path[0]], step = -1;
			for (let i = 1; i < path.length; i++) {
				const next = Math.round(((blended[i - 1] + blended[i]) / 2) * STEPS);
				if (step >= 0 && next !== step) { add(line, step); line = [path[i - 1]]; }
				step = next;
				line.push(path[i]);
			}
			add(line, step);
		}
	}
	return { type: "FeatureCollection", features };
}

/** Bounding box [minLng, minLat, maxLng, maxLat] of the road lines, or null when there are none. */
export function heatmapBounds(data: HeatmapGeoJson): [number, number, number, number] | null {
	let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
	for (const feature of data.features) for (const [lng, lat] of feature.geometry.coordinates) {
		if (lng < minLng) minLng = lng;
		if (lat < minLat) minLat = lat;
		if (lng > maxLng) maxLng = lng;
		if (lat > maxLat) maxLat = lat;
	}
	return data.features.length ? [minLng, minLat, maxLng, maxLat] : null;
}

export function removeHeatmapLayer(map: mapboxgl.Map): void {
	try {
		for (const id of [HEATMAP_LAYER_ID, ...OLD_LAYER_IDS]) if (map.getLayer(id)) map.removeLayer(id);
		if (map.getSource(HEATMAP_SOURCE_ID)) map.removeSource(HEATMAP_SOURCE_ID);
	} catch { /* Map already disposed or style mid-swap. */ }
}

/** Adds, updates or removes the travel heat layer: lines over the roads driven, shading from blue (once) to red (most). */
export function applyHeatmapLayer(map: mapboxgl.Map, data: HeatmapGeoJson, visible: boolean): void {
	if (!visible) {
		removeHeatmapLayer(map);
		return;
	}
	if (!map.isStyleLoaded()) return;
	const existing = map.getSource(HEATMAP_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
	if (existing) existing.setData(data);
	else map.addSource(HEATMAP_SOURCE_ID, { type: "geojson", data });
	if (!map.getLayer(HEATMAP_LAYER_ID)) {
		map.addLayer({
			id: HEATMAP_LAYER_ID,
			type: "line",
			source: HEATMAP_SOURCE_ID,
			slot: "middle",
			layout: { "line-cap": "round", "line-join": "round", "line-sort-key": ["get", "w"] },
			paint: {
				// Regular routes are drawn wider, so they stand out from far away.
				"line-width": [
					"interpolate", ["exponential", 1.6], ["zoom"],
					8, ["+", 1.5, ["*", 1.5, ["get", "w"]]],
					12, ["+", 2.5, ["*", 2.5, ["get", "w"]]],
					15, ["+", 5, ["*", 4, ["get", "w"]]],
					18, ["+", 14, ["*", 8, ["get", "w"]]],
				],
				"line-emissive-strength": 1,
				"line-color": [
					"interpolate", ["linear"], ["get", "w"],
					0, "#2563eb",
					0.2, "#06b6d4",
					0.4, "#22c55e",
					0.6, "#facc15",
					0.8, "#f97316",
					1, "#ef4444",
				],
			},
		}, ABOVE_LAYER_IDS.find(id => map.getLayer(id)));
	}
}
