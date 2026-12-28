/**
 * Constellations: the map as the night sky. The land is a field of stars (starsSky.ts), towns are the bright ones, and roads are the lines
 * between them, with a star wherever one bends, meets another or ends. Roads driven before turn to gold.
 */
import type { LayerSpecification, Map as MapboxMap } from "mapbox-gl";
import { byZoom, metresWide, ROAD_METRES, streetData, WORLD_UNTIL, type StreetData } from "../lib/streetData";
import { coasts, layeredLook, NAMES_ONLY, offlineNames, type LookLayer, type Picture, type Scene } from "./layeredLook";
import { PAST_SOURCE } from "./lookData";
import { createComet } from "./starsComet";
import { SKY, skySource } from "./starsSky";
import type { LookContext, LookStyle } from "./types";

const WATER = "#071a3d", GOLD = "#ffc247", PALE_GOLD = "#ffe9b0";
const w = ["get", "w"];

/** Where countries do not agree about a town, Mapbox has it once for each of them. */
const oneOfEach = ({ data, offline }: Scene) => offline ? data.cities.filter : ["all", data.cities.filter, ["match", ["coalesce", ["get", "worldview"], "all"], ["all", "US"], true, false]];
/** How big a town is, 0 to 1. */
const importance = ({ offline }: Scene) => offline
	? ["max", 0, ["min", 1, ["/", ["-", ["coalesce", ["get", "population_rank"], 0], 3], 9]]]
	: ["max", 0, ["min", 1, ["/", ["-", 15, ["coalesce", ["get", "symbolrank"], 15]], 9]]];

/** 1 for motorways and main roads, less for quieter ones. */
const byRoad = (data: StreetData, main: number, middling: number, street: number, service: number) => ["match", data.roadKind,
	["motorway", "trunk", "primary"], main, ["secondary", "tertiary", "motorway_link", "trunk_link", "primary_link"], middling, "service", service, street];

/** The lines of a star chart, every 15 degrees. Points along them keep them round on the globe. */
export function chartLines(): GeoJSON.FeatureCollection<GeoJSON.MultiLineString> {
	const run = (from: number, to: number, at: (n: number) => [number, number]) => { const line: [number, number][] = []; for (let n = from; n <= to; n += 5) line.push(at(n)); return line; };
	const lines: [number, number][][] = [];
	for (let lng = -180; lng < 180; lng += 15) lines.push(run(-75, 75, lat => [lng, lat]));
	for (let lat = -75; lat <= 75; lat += 15) lines.push(run(-180, 180, lng => [lng, lat]));
	const feature = (figure: boolean, coordinates: number[][][]) => ({ type: "Feature" as const, properties: { figure }, geometry: { type: "MultiLineString" as const, coordinates } });
	return { type: "FeatureCollection", features: [feature(false, lines), feature(true, FIGURE.map(line => line.map(point => [...point])))] };
}

/** Up and down New Zealand along the main highways, town by town: the constellation it is from far away, where the roads themselves are not in the data yet. */
const FIGURE: readonly (readonly [lng: number, lat: number][])[] = [
	[[173.26, -35.11], [173.8, -35.41], [174.32, -35.73], [174.76, -36.85], [175.28, -37.79], [175.87, -38.22], [176.07, -38.69], [175.81, -38.99], [175.39, -40.17], [175.29, -40.62], [174.78, -41.29]],
	[[175.28, -37.79], [176.17, -37.68], [176.99, -37.95], [177.29, -38], [178.02, -38.66], [177.43, -39.04], [176.92, -39.49], [176.1, -40.21], [175.61, -40.36], [175.39, -40.17], [175.05, -39.93], [174.28, -39.59], [174.08, -39.06], [175.17, -38.33], [175.28, -37.79]],
	[[175.87, -38.22], [176.25, -38.14], [176.17, -37.68]], [[176.07, -38.69], [176.92, -39.49]], [[176.1, -40.21], [175.66, -40.95], [174.78, -41.29]],
	[[174.01, -41.29], [173.95, -41.51], [173.68, -42.4], [172.64, -43.53], [171.75, -43.9], [171.25, -44.39], [170.97, -45.1], [170.5, -45.87], [169.74, -46.24], [168.94, -46.1], [168.35, -46.41], [167.72, -45.41], [168.66, -45.03]],
	[[173.95, -41.51], [173.28, -41.27], [171.6, -41.75], [171.21, -42.45], [170.96, -42.72], [170.02, -43.46], [169.04, -43.88], [169.14, -44.69], [169.2, -45.04]], [[171.21, -42.45], [172.64, -43.53]],
	[[171.25, -44.39], [170.1, -44.26], [169.2, -45.04], [168.66, -45.03]], [[169.2, -45.04], [169.39, -45.26], [170.5, -45.87]],
];

/** A star with a soft glow and a cross of light, `size` pixels across. */
export function flare(size: number, [r, g, b]: readonly [number, number, number]): Picture {
	const data = new Uint8ClampedArray(size * size * 4), middle = (size - 1) / 2;
	for (let i = 0; i < size * size; i++) {
		const x = Math.abs((i % size) - middle) / (size / 2), y = Math.abs(Math.floor(i / size) - middle) / (size / 2), far = Math.hypot(x, y);
		const glow = 0.5 * Math.exp(-far * far * 14), core = Math.min(1, 1.6 * Math.exp(-far * far * 190));
		const cross = 0.95 * (Math.exp(-y * 75) * Math.max(0, 1 - x) ** 2.4 + Math.exp(-x * 75) * Math.max(0, 1 - y) ** 2.4);
		const light = Math.min(1, glow + core + cross) * Math.max(0, Math.min(1, (1 - far) * 6)), white = Math.min(1, core + cross * 0.5);
		data.set([r + (255 - r) * white, g + (255 - g) * white, b + (255 - b) * white, light * 255], i * 4);
	}
	return { data: { width: size, height: size, data } };
}

function layers(scene: Scene): LookLayer[] {
	const { data, dark, offline } = scene, metres = ROAD_METRES(data), dim = dark ? 0.78 : 1;
	const line = { "line-emissive-strength": 1 }, round = { "line-cap": "round", "line-join": "round" };
	const roads = { type: "line", source: "streets", ...data.roads, minzoom: 6 }, past = { type: "line", source: "past", layout: { "line-join": "round" } };
	const driven = (id: string): LookLayer => ({ id, type: "line", source: id, minzoom: 9, layout: round, paint: { ...line, "line-color": PALE_GOLD, "line-width": byZoom(9, 1.5, 16, 3, 19, 5), "line-opacity": 0.95 * dim } });
	const { far, near } = coasts(scene, [
		// Empty and starless, with a mist of light along the shore. (The download's rough sea, further out, must not show through it.)
		{ id: "water", type: "fill", source: "streets", ...data.water, paint: { "fill-color": WATER, "fill-opacity": offline ? ["step", ["zoom"], 1, WORLD_UNTIL, 0.88] : 0.88, "fill-antialias": false, "fill-emissive-strength": 1 } },
		{ id: "shore", type: "line", source: "streets", ...data.water, layout: { "line-join": "round" }, paint: { ...line, "line-color": "#4f94ff", "line-width": byZoom(0, 1, 10, 1.4, 14, 3.5, 18, 9), "line-blur": byZoom(0, 0.4, 10, 0.6, 14, 2.6, 18, 7), "line-opacity": byZoom(4, 0.6, 9, 0.6, 13, 0.8 * dim) } },
	], { "fill-color": "#0f0d24" });
	return [
		{ id: "ground", type: "background", paint: { "background-color": `rgb(${SKY.join(",")})`, "background-emissive-strength": 1 } },
		{ id: "sky", type: "raster", source: "sky", paint: { "raster-opacity": dark ? 0.8 : 1, "raster-fade-duration": 0, "raster-emissive-strength": 1 } },
		...far,
		{ id: "green", type: "fill", source: "streets", ...data.parks, minzoom: 9, paint: { "fill-color": "#1fa37a", "fill-opacity": byZoom(9, 0, 12, 0.17 * dim), "fill-antialias": false, "fill-emissive-strength": 1 } },
		...near,
		{ id: "chart", type: "line", source: "chart", maxzoom: 8, paint: { ...line, "line-color": ["case", ["get", "figure"], "#cfdcff", "#8fa8ff"], "line-width": ["case", ["get", "figure"], 1.4, 0.8], "line-opacity": byZoom(0, ["case", ["get", "figure"], 0, 0.22], 3, ["case", ["get", "figure"], 0, 0.22], 4.5, ["case", ["get", "figure"], 0.7, 0.22], 5.6, ["case", ["get", "figure"], 0.7, 0.2], 6.8, ["case", ["get", "figure"], 0, 0.15], 8, 0) } },
		// Dashed, as the borders between constellations are on a star chart.
		{ id: "borders", type: "line", source: "world", ...data.borders, maxzoom: 10, paint: { ...line, "line-color": "#a9a4e8", "line-width": 1, "line-dasharray": [4, 3], "line-opacity": byZoom(0, 0.5, 7, 0.4, 10, 0) } },
		{ ...roads, id: "roads", minzoom: 12, layout: { "line-join": "round" }, paint: { ...line, "line-color": ["match", data.roadKind, ["motorway", "trunk", "primary"], dark ? "#2f4186" : "#3c52a8", "service", dark ? "#1f2c60" : "#27377a", dark ? "#293a7a" : "#334896"], "line-width": metresWide(metres, 4), "line-blur": metresWide(4.5), "line-opacity": byZoom(12, 0, 15, 1) } },
		{ ...roads, id: "threads", layout: round, paint: { ...line, "line-color": "#dbe5ff", "line-width": byZoom(6, 1, 13, byRoad(data, 2, 1.4, 0.8, 0.5), 17, byRoad(data, 3, 2.6, 2, 1)), "line-opacity": byZoom(6, 0, 6.8, 0.6 * dim, 10, byRoad(data, 0.75 * dim, 0.5 * dim, 0.3 * dim, 0), 13.5, byRoad(data, 0.85 * dim, 0.7 * dim, 0.5 * dim, 0), 17, byRoad(data, 0.95 * dim, 0.9 * dim, 0.8 * dim, 0.5 * dim)) } },
		{ ...past, id: "past", paint: { ...line, "line-color": GOLD, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 5, ["+", 1, ["*", 1.5, w]], 14, ["+", 4, ["*", 5, w]], 18, ["+", 16, ["*", 18, w]]], "line-blur": ["interpolate", ["exponential", 1.6], ["zoom"], 5, 0.4, 14, 3, 18, 12], "line-opacity": ["*", dim, ["+", 0.3, ["*", 0.5, w]]] } },
		driven("trail"), driven("trail-end"),
	];
}

/**
 * The stars themselves. They go in the slot above the route line: circles and symbols are not drawn into the ground as lines and
 * shapes are, and among them they split it into parts that each cost time in every frame.
 */
function starLayers(scene: Scene): LookLayer[] {
	const { data, dark, picture } = scene, dim = dark ? 0.78 : 1;
	return [
		{ id: "figure", type: "circle", source: "chart", filter: ["get", "figure"], minzoom: 4, maxzoom: 8, paint: { "circle-color": "#ffffff", "circle-radius": 2.2, "circle-blur": 0.4, "circle-opacity": byZoom(4, 0, 4.5, 0.9, 5.6, 0.9, 6.8, 0), "circle-emissive-strength": 1 } },
		// A circle for a line is one at every point of it: the bends, the ends, and most of the places where roads meet.
		{ id: "joints", type: "circle", source: "streets", "source-layer": data.roads["source-layer"], filter: ["all", data.roads.filter, ["!=", data.roadKind, "service"]], minzoom: 11, paint: { "circle-color": "#ffffff", "circle-radius": byZoom(11, byRoad(data, 1, 0.6, 0, 0), 14, byRoad(data, 1.7, 1.3, 0.9, 0), 17, ["*", ["match", ["%", ["to-number", ["id"], 0], 4], 0, 1.7, 1, 1.25, 0.9], byRoad(data, 2.8, 2.5, 2.1, 0)]), "circle-blur": 0.6, "circle-opacity": 0.9 * dim, "circle-pitch-alignment": "map", "circle-emissive-strength": 1 } },
		{ id: "often", type: "symbol", source: "past", minzoom: 9, layout: { "symbol-placement": "line", "symbol-spacing": 60, "icon-image": picture("gold"), "icon-rotation-alignment": "viewport", "icon-pitch-alignment": "viewport", "icon-size": byZoom(9, ["+", 0.15, ["*", 0.3, w]], 17, ["+", 0.35, ["*", 0.75, w]]), "icon-allow-overlap": true, "icon-ignore-placement": true }, paint: { "icon-opacity": dim, "icon-emissive-strength": 1 } },
		// (Mapbox writes a town's name over its star from near by, which has to stay readable.)
		{ id: "towns", type: "symbol", source: "streets", ...data.cities, filter: oneOfEach(scene), maxzoom: 13, layout: { "icon-image": ["match", ["%", ["length", ["to-string", data.name]], 3], 0, picture("blue"), 1, picture("white"), picture("gold")], "icon-size": byZoom(1, ["+", 0.15, ["*", 0.35, importance(scene)]], 6, ["+", 0.25, ["*", 1.1, importance(scene)]], 11, ["+", 0.5, ["*", 1.6, importance(scene)]]), "icon-allow-overlap": true, "icon-ignore-placement": true }, paint: { "icon-opacity": scene.offline ? byZoom(10, 1, 13, 0) : byZoom(7, 1, 10, 0.6, 13, 0), "icon-emissive-strength": 1 } },
	];
}


const PREFIX = "brava-stars-";
const drawn = layeredLook({
	id: "stars", layers,
	settings: ({ dark }) => ({ ...NAMES_ONLY, colorRoadLabels: "#ffffff", colorPlaceLabels: "#eef2ff", ...offlineNames({ road: dark ? "#c6cee6" : "#eef2ff", water: "#6fa3d8", edge: "#070a1c" }) }),
	sources: () => ({ sky: skySource(), chart: { type: "geojson", data: chartLines() } }),
	pictures: () => ({ blue: flare(128, [120, 170, 255]), white: flare(128, [200, 215, 255]), gold: flare(128, [255, 194, 71]) }),
});

function apply(map: MapboxMap, context: LookContext): void {
	drawn.apply(map, context);
	const data = streetData(context.offline), scene: Scene = { ...context, data, dark: context.period === "night", picture: name => PREFIX + name };
	try {
		for (const layer of starLayers(scene)) {
			const id = PREFIX + layer.id, source = layer.source === "past" ? PAST_SOURCE : layer.source === "chart" ? `${PREFIX}chart` : data.source;
			if (!map.getLayer(id)) map.addLayer({ slot: "top", ...layer, id, source } as unknown as LayerSpecification);
			else for (const [key, value] of Object.entries(layer.paint as Record<string, unknown>)) if (JSON.stringify(map.getPaintProperty(id, key as never)) !== JSON.stringify(value)) map.setPaintProperty(id, key as never, value as never);
		}
	} catch (cause) { console.warn("The stars map look could not put its stars on:", cause); }
}

export const stars: LookStyle = {
	...drawn, apply, createCar: createComet,
	isOn: map => drawn.isOn(map) && !!map.getLayer(`${PREFIX}towns`),
};
