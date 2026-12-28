/**
 * The common part of the map styles that are made of ordinary map layers: putting them on beneath everything the app draws, keeping
 * them up to date with the time of day, drawing them from the online or the downloaded map, and taking them off without a trace.
 * A style itself is then only a list of layers (and pictures for its patterns).
 */
import type { LayerSpecification, Map as MapboxMap, SourceSpecification } from "mapbox-gl";
import { setStyleSettings, type BasemapSettings } from "../lib/basemapSettings";
import { lowestDrawing, nextDrawing, SOLIDS, type MapLook } from "../lib/mapLooks";
import { streetData, WORLD_UNTIL, type StreetData } from "../lib/streetData";
import { LIVE_SOURCES, PAST_SOURCE, TRAIL_END_SOURCE, TRAIL_SOURCE } from "./lookData";
import type { LookContext, LookStyle } from "./types";

/** Where a layer's shapes come from: the street map, one tile of the whole world (see `coasts`), or the drive (see lookData.ts). A style's own sources go by their own names. */
const SHARED: Record<string, string> = { trail: TRAIL_SOURCE, "trail-end": TRAIL_END_SOURCE, past: PAST_SOURCE };
export type LookLayer = Record<string, unknown> & { /** Without the style's prefix. */ id: string; type: string; source?: string };
export interface Picture { data: { width: number; height: number; data: Uint8Array | Uint8ClampedArray } | ImageData; pixelRatio?: number }
export interface Scene extends LookContext { data: StreetData; /** It is night, so the style should not glare. */ dark: boolean; /** The full name of one of the style's pictures. */ picture: (name: string) => string }

export interface LayeredLook {
	id: MapLook;
	/** The basemap's settings while the style is on. */
	settings: (scene: Scene) => BasemapSettings;
	/** The style's layers, the lowest first. They may differ by day and night in paint only. */
	layers: (scene: Scene) => LookLayer[];
	/** Pictures for patterns and icons, drawn the first time they are needed. */
	pictures?: () => Record<string, Picture>;
	/** Sources of its own. */
	sources?: (scene: Scene) => Record<string, SourceSpecification>;
}

/** Nothing but the names is left of the basemap: no icons, 3D or paths, which cost time to draw under a style that covers them. */
export const NAMES_ONLY: BasemapSettings = {
	showTransitLabels: false, showPointOfInterestLabels: false, showLandmarkIcons: false, showLandmarkIconLabels: false, showAdminBoundaries: false,
	showPedestrianRoads: false, show3dObjects: false, show3dBuildings: false, show3dTrees: false, show3dLandmarks: false, show3dFacades: false,
};

/** The colours of the downloaded map's names. Mapbox's have settings of their own (`colorRoadLabels`, `colorPlaceLabels`, and water's comes from `colorWater`), and each map ignores the other's. */
export const offlineNames = ({ road, place = road, water, edge }: { road: string; place?: string; water: string; edge: string }): BasemapSettings =>
	({ offlineRoadLabels: road, offlinePlaceLabels: place, offlineWaterLabels: water, offlineLabelHalo: edge });

/**
 * A pattern for fills that changes with the zoom: `first`, then others from given zooms. Each tile has only the pictures of its own zoom, and a tilted map with
 * hills has tiles of a lower zoom in the distance, which would show some other picture. An expression that reads the shape as well is worked out for each tile.
 */
export function patternByZoom(first: string, ...then: (readonly [from: number, name: string])[]): unknown[] {
	const each = (name: string) => ["case", ["==", ["geometry-type"], "Point"], ["image", name], ["image", name]];
	return ["step", ["zoom"], each(first), ...then.flatMap(([from, name]) => [from, each(name)])];
}

/** From here the download's own tiles have a New Zealand worth drawing. */
const HOME_FROM = 3.5;
/**
 * The sea, lakes and shores (`layers`), there from the globe down to the street. Online one source has every zoom. The download has one tile
 * for the whole world, with New Zealand in a few straight lines, so its own land (`ground`, one or more paints like the style's
 * background) and its own sea go over that. What lies on the land goes on after `far` (which is empty online) and before `near`.
 */
export function coasts({ offline }: Scene, layers: LookLayer[], ...ground: Record<string, unknown>[]): { far: LookLayer[]; near: LookLayer[] } {
	if (!offline) return { far: [], near: layers };
	const land = { type: "fill", source: "streets", "source-layer": "earth", filter: ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false], minzoom: HOME_FROM, maxzoom: WORLD_UNTIL };
	return {
		far: [
			...layers.map(layer => ({ ...layer, id: `${layer.id}-world`, source: "world", maxzoom: WORLD_UNTIL })),
			...ground.map((paint, i) => ({ ...land, id: `mainland-${i}`, paint: { "fill-antialias": false, "fill-emissive-strength": 1, ...paint } })),
		],
		near: layers.map(layer => ({ ...layer, minzoom: HOME_FROM })),
	};
}

export function layeredLook({ id: look, settings, layers, pictures, sources }: LayeredLook): Pick<LookStyle, "apply" | "remove" | "isOn"> {
	const prefix = `brava-${look}-`;
	const drawn = new WeakMap<MapboxMap, { offline: boolean; /** All of it is on: Mapbox may refuse part of it while it is still loading. */ whole: boolean; paint: Map<string, Record<string, unknown>> }>();
	let made: Record<string, Picture> | undefined;
	const ours = (map: MapboxMap) => (map.getStyle()?.layers ?? []).filter(layer => layer.id.startsWith(prefix)).map(layer => layer.id);

	const isOn = (map: MapboxMap) => { const has = drawn.get(map); return !!has?.whole && [...has.paint.keys()].every(id => !!map.getLayer(id)); };
	const remove = (map: MapboxMap) => {
		if (!drawn.has(map)) return;
		try {
			for (const id of ours(map)) map.removeLayer(id);
			const { sources: all } = map.getStyle() ?? { sources: {} };
			const shared = new Set([...Object.keys(streetData(true).sources), ...Object.keys(streetData(false).sources), ...Object.keys(LIVE_SOURCES)]);
			for (const id of Object.keys(all)) if (id.startsWith(prefix) || shared.has(id)) map.removeSource(id);
			for (const name of Object.keys(made ?? {})) if (map.hasImage(prefix + name)) map.removeImage(prefix + name);
			drawn.delete(map);
		} catch (cause) { console.warn(`The ${look} map look could not be removed:`, cause); }
	};
	const apply = (map: MapboxMap, context: LookContext) => {
		try {
			if (drawn.has(map) && drawn.get(map)!.offline !== context.offline) remove(map);
			const data = streetData(context.offline);
			const scene: Scene = { ...context, data, dark: context.period === "night", picture: name => prefix + name };
			setStyleSettings(map, settings(scene));
			const wanted = layers(scene), own = sources?.(scene) ?? {};
			let has = drawn.get(map);
			if (!has) drawn.set(map, has = { offline: context.offline, whole: false, paint: new Map() });
			made ??= pictures?.() ?? {};
			for (const [name, { data: picture, pixelRatio = 2 }] of Object.entries(made)) if (!map.hasImage(prefix + name)) map.addImage(prefix + name, picture, { pixelRatio });
			const sourceFor = (name: string): string => {
				const id = name === "streets" ? data.source : name === "world" ? data.world : SHARED[name] ?? prefix + name;
				if (!map.getSource(id)) map.addSource(id, data.sources[id] ?? (LIVE_SOURCES[id] ? { type: "geojson", data: LIVE_SOURCES[id](), tolerance: 0.2 } : own[name]));
				return id;
			};
			// From the top down, each beneath the one before, so one that had gone missing goes back in its own place.
			let above = nextDrawing(map, SOLIDS), ground = false;
			for (const layer of [...wanted].reverse()) {
				if (!ground && !(layer.metadata as { solid?: boolean } | undefined)?.solid) { ground = true; above = lowestDrawing(map); }
				const id = prefix + layer.id, paint = (layer.paint ?? {}) as Record<string, unknown>, old = has.paint.get(id);
				if (!map.getLayer(id)) map.addLayer({ slot: "middle", ...layer, id, ...(layer.source ? { source: sourceFor(layer.source) } : {}) } as unknown as LayerSpecification, above);
				else if (old) for (const [key, value] of Object.entries(paint)) if (JSON.stringify(old[key]) !== JSON.stringify(value)) map.setPaintProperty(id, key as never, value as never);
				has.paint.set(id, paint);
				above = id;
			}
			has.whole = true;
		} catch (cause) { console.warn(`The ${look} map look could not be applied:`, cause); }
	};
	return { apply, remove, isOn };
}
