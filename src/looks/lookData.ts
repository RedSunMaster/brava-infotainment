/**
 * What the map styles know about the drive: where the car is this moment, the way it has come since the app started, and the roads
 * this driver has been on before. Kept here and not in the styles, so a style picked half way through a drive has all of it.
 */
import type { GeoJSONSource, Map as MapboxMap } from "mapbox-gl";
import { distanceM, type LngLat } from "../lib/exploration";
import type { HeatmapGeoJson } from "../lib/heatmapLayer";

/** The car as it is drawn, brought up to date on every frame of the map. `accel` is metres per second squared, less than 0 when braking. `wet` is how hard it is raining, 0 to 1. */
export const carNow: { pos: LngLat | null; bearing: number; speedMs: number; accel: number; wet: number } = { pos: null, bearing: 0, speedMs: 0, accel: 0, wet: 0 };

/** A stretch driven at about the same speed in the same weather. `from` and `to` are metres since the start of the trail. */
export interface Stretch { /** Metres per second, in steps of 5: 2.5, 7.5, 12.5 and so on. */ speed: number; wet: number; from: number; to: number }
export type TrailGeoJson = GeoJSON.FeatureCollection<GeoJSON.LineString, Stretch>;

const SPACING_M = 4;
/** Further than this from the last point is not the same road: lost reception, or another place altogether. */
const GAP_M = 250;
const LONGEST_M = 400;
/** About 60 km or more of driving. Older than that is let go. */
const MOST_STRETCHES = 600;
const SPEED_STEP = 5, FASTEST_STEP = 7;
/** Points this near the straight line between their neighbours are dropped. */
const STRAIGHT_M = 0.5;

function thinned(line: readonly LngLat[]): LngLat[] {
	const out = [line[0]], east = 111_195 * Math.cos((line[0][1] * Math.PI) / 180), north = 111_195;
	for (let i = 1; i < line.length - 1; i++) {
		const a = out[out.length - 1], b = line[i + 1], p = line[i];
		const bx = (b[0] - a[0]) * east, by = (b[1] - a[1]) * north, px = (p[0] - a[0]) * east, py = (p[1] - a[1]) * north;
		// Only a little is ever left out in one go, or a long gentle bend would be cut straight.
		if (Math.abs(bx * py - by * px) > STRAIGHT_M * (Math.hypot(bx, by) || 1) || Math.hypot(px, py) > 40) out.push(p);
	}
	out.push(line[line.length - 1]);
	return out;
}

/** The way the car has come, as stretches of line. */
export class Trail {
	private stretches: TrailGeoJson["features"] = [];
	private points: LngLat[] = [];
	private step = 0;
	private wet = 0;
	private from = 0;
	private metres = 0;
	/** Goes up when the finished part changes. The last stretch, still being driven, is always changing. */
	version = 0;

	add(pos: LngLat, speedMs: number, wet = 0): void {
		const last = this.points[this.points.length - 1];
		const metres = last ? distanceM(last, pos) : 0;
		if (last && metres < SPACING_M) return;
		const rain = Math.round(Math.max(0, Math.min(1, wet)) * 4) / 4;
		if (!last || metres > GAP_M) { this.finish(); this.points = [pos]; this.step = stepOf(speedMs); this.wet = rain; return; }
		// Not back and forth between two steps on a road driven at the speed where they meet.
		const step = Math.abs(speedMs / SPEED_STEP - (this.step + 0.5)) > 0.7 ? stepOf(speedMs) : this.step;
		if (step !== this.step || rain !== this.wet || this.metres - this.from > LONGEST_M) { this.finish(); this.points = [last]; this.step = step; this.wet = rain; }
		this.points.push(pos);
		this.metres += metres;
	}

	private finish(): void {
		if (this.points.length > 1) { this.stretches.push(this.feature(thinned(this.points))); this.version++; }
		if (this.stretches.length > MOST_STRETCHES) this.stretches = this.stretches.slice(-MOST_STRETCHES);
		this.from = this.metres;
	}
	private feature(coordinates: LngLat[]): TrailGeoJson["features"][number] {
		return { type: "Feature", geometry: { type: "LineString", coordinates }, properties: { speed: (this.step + 0.5) * SPEED_STEP, wet: this.wet, from: this.from, to: this.metres } };
	}

	/** Every finished stretch. */
	done(): TrailGeoJson { return { type: "FeatureCollection", features: this.stretches }; }
	/** The stretch being driven, right up to the car. */
	end(car: LngLat | null): TrailGeoJson {
		const last = this.points[this.points.length - 1];
		const line = car && last && distanceM(last, car) < GAP_M ? [...this.points, car] : this.points;
		return { type: "FeatureCollection", features: line.length > 1 ? [this.feature(line)] : [] };
	}
	/** Metres driven since it began. */
	get length(): number { return this.metres; }
	clear(): void { this.stretches = []; this.points = []; this.metres = this.from = 0; this.version++; }
}
const stepOf = (speedMs: number) => Math.max(0, Math.min(FASTEST_STEP, Math.floor(speedMs / SPEED_STEP)));

export const trail = new Trail();
const NOTHING: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
let past: HeatmapGeoJson | null = null;
export const drivenBefore = (): HeatmapGeoJson | typeof NOTHING => past ?? NOTHING;

/**
 * The sources a style can draw them from: the finished trail; the last bit of it, which reaches the car and changes several times a
 * second; and every road driven before today (lines whose `w` goes from 0, driven once, to 1, driven all the time).
 */
export const TRAIL_SOURCE = "brava-look-trail", TRAIL_END_SOURCE = "brava-look-trail-end", PAST_SOURCE = "brava-look-past";
export const LIVE_SOURCES: Record<string, () => GeoJSON.FeatureCollection> = {
	[TRAIL_SOURCE]: () => trail.done(), [TRAIL_END_SOURCE]: () => trail.end(carNow.pos), [PAST_SOURCE]: drivenBefore,
};
const put = (map: MapboxMap, id: string) => { (map.getSource(id) as GeoJSONSource | undefined)?.setData(LIVE_SOURCES[id]()); };

export function setDrivenBefore(map: MapboxMap | null, roads: HeatmapGeoJson | null): void {
	past = roads;
	if (map) put(map, PAST_SOURCE);
}
const shown = new WeakMap<MapboxMap, number>();
/** Brings the trail on the map up to date, if the style on it draws one. */
export function showTrail(map: MapboxMap): void {
	if (!map.getSource(TRAIL_END_SOURCE)) return;
	put(map, TRAIL_END_SOURCE);
	if (shown.get(map) === trail.version) return;
	shown.set(map, trail.version);
	put(map, TRAIL_SOURCE);
}
