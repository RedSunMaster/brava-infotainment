/**
 * The map as a circuit board: green lacquer, roads as gold and copper tracks, every building as a part soldered to it, and the way the
 * car has come as the one live track, glowing brightest just behind it.
 */
import type { ExpressionSpecification, Map as MapboxMap, SourceSpecification } from "mapbox-gl";
import { byZoom, metresWide, type StreetData } from "../lib/streetData";
import { PARTS_WHOLE, partsLayers, partsLost, partsReady, partsSource } from "./circuitBuildings";
import { createSpark } from "./circuitCar";
import { circuitPictures } from "./circuitPictures";
import { coasts, layeredLook, NAMES_ONLY, offlineNames, patternByZoom, type LookLayer, type Scene } from "./layeredLook";
import { trail } from "./lookData";
import type { LookStyle } from "./types";

type Expression = ExpressionSpecification;
const as = (value: unknown) => value as Expression;

const MOTORWAYS = ["motorway", "trunk"], MAIN = ["primary", "secondary"], RAMPS = ["motorway_link", "trunk_link", "primary_link", "secondary_link"];
/** A value for each size of road. */
const bySize = ({ roadKind }: StreetData, motorway: unknown, main: unknown, middle: unknown, street: unknown, service: unknown) =>
	as(["match", roadKind, MOTORWAYS, motorway, MAIN, main, [...RAMPS, "tertiary", "tertiary_link"], middle, "service", service, street]);

/** Metres from the end of the finished trail, and the colours of the core and of the glow round it there. */
const FADE = [[0, "#f2ffff", "#00a2ff"], [500, "#b4f5ff", "#0089e0"], [1500, "#5fd3ec", "#0a68ad"], [4000, "#37a0bb", "#0b4a7a"], [10_000, "#2a7488", "#0a3552"]] as const;
/** How far the finished part of the trail reaches. Older stretches are measured back from here. */
export const trailEnd = (): number => { const { features } = trail.done(); return features.length ? features[features.length - 1].properties.to : 0; };
/** The live track's colour on each stretch, fading with the distance driven since. */
export const fade = (end: number, glow: boolean): Expression => as(["interpolate", ["linear"], ["-", Math.round(end), ["get", "to"]], ...FADE.flatMap(([metres, core, around]) => [metres, glow ? around : core])]);

export function circuitLayers(scene: Scene): LookLayer[] {
	const { data, dark, picture } = scene;
	const metres = bySize(data, 17, 13, 10.5, 8, 4.5), atLeast = bySize(data, 1.9, 1.4, 1, 0.7, 0.4);
	const gold = dark ? ["#d9a23c", "#cf9436", "#b87a38", "#94592f", "#6b452b"] : ["#f7c04c", "#eeb044", "#d18e42", "#ab6a38", "#7c5232"];
	const round = { "line-cap": "round", "line-join": "round" };
	const roads = { type: "line", source: "streets", ...data.roads };
	const ordered = { ...round, "line-sort-key": bySize(data, 4, 3, 2, 1, 0) };
	// Without the separate parts Mapbox has of some buildings, which lie on top of the whole.
	const whole = ["all", data.buildings.filter, ["!=", ["get", "type"], "building:part"]];
	const parts = partsReady() ? partsLayers(scene) : null;
	// The glow is the line's own soft border, so the whole of it is one layer.
	const live = (id: string, source: string): LookLayer => ({
		id, type: "line", source, layout: { "line-join": "round" },
		paint: { "line-color": fade(trailEnd(), false), "line-border-color": fade(trailEnd(), true), "line-width": byZoom(10, 8, 15, 16, 17, 33, 19, 52), "line-border-width": byZoom(10, 3, 15, 6, 17, 12.5, 19, 20), "line-blur": byZoom(10, 1.5, 15, 4, 17, 9, 19, 14), "line-emissive-strength": 1 },
	});
	const { far, near } = coasts(scene, [
		{ id: "water", type: "fill", source: "streets", ...data.water, paint: { "fill-antialias": false, "fill-pattern": patternByZoom(picture("deep"), [7, picture("plane")]), "fill-emissive-strength": 1 } },
		{ id: "coast", type: "line", source: "streets", ...data.water, layout: { "line-join": "round" }, paint: { "line-color": "#3aa79a", "line-width": byZoom(0, 0.9, 6, 1.2, 10, 1, 15, 1.6), "line-opacity": byZoom(13.5, 1, 15, 0), "line-emissive-strength": 1 } },
	], { "fill-pattern": picture("ground") });
	return [
		{ id: "ground", type: "background", paint: { "background-pattern": picture("ground"), "background-emissive-strength": 1 } },
		...far,
		{ id: "parks", type: "fill", source: "streets", "source-layer": data.parks["source-layer"], filter: ["any", data.parks.filter, data.woods.filter], minzoom: 9, paint: { "fill-antialias": false, "fill-pattern": picture("pour"), "fill-opacity": byZoom(9, 0, 11, 0.7, 14, 1), "fill-emissive-strength": 1 } },
		...near,
		{ id: "borders", type: "line", source: "world", ...data.borders, maxzoom: 9, paint: { "line-color": "#dfe9df", "line-width": 0.8, "line-dasharray": [3, 3], "line-opacity": 0.4, "line-emissive-strength": 1 } },
		{ id: "rails", type: "line", source: "streets", ...data.rails, minzoom: 11, layout: { "line-join": "round" }, paint: { "line-pattern": picture("ribbon"), "line-width": metresWide(5.5, 0, 1.6), "line-opacity": byZoom(11, 0, 12.5, 0.9), "line-emissive-strength": 1 } },
		// Buildings are plain chips from further out, and near by the parts they are, which are made from the same shapes.
		{ id: "chips", type: "fill", source: "streets", ...data.buildings, filter: whole, minzoom: 14.5, ...(parts ? { maxzoom: PARTS_WHOLE } : {}), paint: { "fill-color": "#0b0e11", "fill-outline-color": ["case", [">=", data.buildingMetres, 12], dark ? "#4a565c" : "#7d8a88", "#2b3338"], "fill-opacity": byZoom(14.5, 0, 15.2, 1), "fill-emissive-strength": 1 } },
		...(parts?.under ?? []),
		// A track: the metal, and down the middle a shine, or on a big road the slit between its two halves.
		{ ...roads, id: "tracks", minzoom: 6, layout: ordered, paint: { "line-color": bySize(data, gold[0], gold[1], gold[2], gold[3], gold[4]), "line-width": as(["interpolate", ["exponential", 2], ["zoom"], 6, atLeast, 11, atLeast, 22, ["*", metres, 73.3]]), "line-emissive-strength": 1 } },
		{ ...roads, id: "middles", minzoom: 14, layout: ordered, paint: { "line-color": bySize(data, "#4a2f0c", "#4a2f0c", dark ? "#cf9047" : "#eab163", dark ? "#ac6d3c" : "#cd8a50", dark ? "#7d5433" : "#94663f"), "line-width": metresWide(bySize(data, 2.6, 2.1, 4, 3, 1.4)), "line-opacity": byZoom(14, 0, 15, 1), "line-emissive-strength": 1 } },
		live("trail", "trail"), live("end", "trail-end"),
		{ id: "cities", type: "circle", source: "streets", ...data.cities, minzoom: 4, maxzoom: 9, paint: { "circle-color": "#04140f", "circle-radius": 1.8, "circle-stroke-color": "#f0b84a", "circle-stroke-width": 2.2, "circle-opacity": byZoom(7.5, 1, 9, 0), "circle-stroke-opacity": byZoom(7.5, 1, 9, 0), "circle-emissive-strength": 1, "circle-pitch-alignment": "map" } },
		...(scene.offline ? [] : [junctions(scene)]),
		// Solid, so they come last and hide what is behind them. (The route goes over them: it is always in sight.)
		...(parts?.over ?? []),
	];
}

/** Lamps at the traffic lights and pads where streets turn round, which only the online data has. */
function junctions({ data, picture }: Scene): LookLayer {
	const lights = as(["==", ["get", "class"], "traffic_signals"]);
	return {
		id: "junctions", type: "symbol", source: "streets", "source-layer": data.roads["source-layer"], minzoom: 15,
		filter: ["match", ["get", "class"], ["traffic_signals", "turning_circle", "turning_loop", "mini_roundabout"], true, false],
		layout: {
			"icon-image": ["case", lights, picture("lamp"), picture("pad")], "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-pitch-alignment": "map", "icon-rotation-alignment": "map",
			"icon-size": ["interpolate", ["exponential", 2], ["zoom"], 15, ["case", lights, 0.2, 0.16], 18, ["case", lights, 1.25, 1.1]],
		},
		paint: { "icon-opacity": byZoom(15, 0, 15.6, 1), "icon-emissive-strength": 1 },
	};
}

const PAINT_MS = 500;
/** Where the trail on the map is faded from, and when that was set. */
let fadedFrom = 0, fadedAt = 0;

const board = layeredLook({
	id: "circuit", layers: circuitLayers, pictures: circuitPictures,
	sources: ({ offline }): Record<string, SourceSpecification> => partsReady() ? { parts: partsSource(offline) } : {},
	settings: () => ({ ...NAMES_ONLY, colorRoadLabels: "#ffffff", colorPlaceLabels: "#f4fbf5", ...offlineNames({ road: "#f4fbf5", water: "#7fb9cc", edge: "#04140f" }) }),
});
const watched = new WeakSet<MapboxMap>();
/**
 * Mapbox shades solids by where its 3D light comes from, and without one quite another way, much too bright. There is none on the downloaded map when the
 * app starts without signal, nor with the detail setting on. These come from where Mapbox's night light does, and leave everything flat as bright as it is.
 */
const SUN = "brava-circuit-sun", LIGHTS = [
	{ id: "brava-circuit-sky", type: "ambient", properties: { color: "#ffffff", intensity: 0.5 } },
	{ id: SUN, type: "directional", properties: { color: "#ffffff", intensity: 0.8, direction: [270, 20], "cast-shadows": false } },
] as Parameters<MapboxMap["setLights"]>[0];
/** (While the map is loading it will not say.) */
const lit = (map: MapboxMap, only?: string) => { try { return !!map.getLights()?.some(({ id, type }) => only ? id === only : type === "directional"); } catch { return !only; } };

export const circuit: LookStyle = {
	...board,
	apply: (map, context) => {
		board.apply(map, context);
		try { if (!lit(map)) map.setLights(LIGHTS); } catch { /* Asked again: see isOn. */ }
		if (watched.has(map)) return;
		watched.add(map);
		// (Taken off, it is put on again with plain chips: see useMapStyle.)
		map.on("error", ({ error }) => { if (partsLost(error?.message)) board.remove(map); });
	},
	// (The detail setting takes all lights off the map, and so may a change of basemap.)
	isOn: map => board.isOn(map) && (!partsReady() || lit(map)),
	remove: map => { board.remove(map); try { if (lit(map, SUN)) map.setLights(null as unknown as typeof LIGHTS); } catch { /* The map is gone. */ } },
	createCar: createSpark,
	/** Moves the fade on when a stretch is finished: the trail is being read afresh then anyway, and in between nothing needs to change. */
	live: (map: MapboxMap) => {
		const end = trailEnd(), now = performance.now();
		if (end === fadedFrom || now - fadedAt < PAINT_MS) return;
		fadedFrom = end; fadedAt = now;
		if (!map.getLayer("brava-circuit-trail")) return;
		map.setPaintProperty("brava-circuit-trail", "line-color", fade(end, false));
		map.setPaintProperty("brava-circuit-trail", "line-border-color", fade(end, true));
	},
};
