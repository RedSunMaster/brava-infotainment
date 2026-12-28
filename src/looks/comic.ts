import { byZoom, metresWide, type StreetData } from "../lib/streetData";
import { comicPictures } from "./comicPatterns";
import { createComicCar, comicLight } from "./comicCar";
import { coasts, layeredLook, NAMES_ONLY, offlineNames, type LookLayer, type Scene } from "./layeredLook";
import type { LookStyle } from "./types";

/** The black of the drawing. By night it is a deep blue, as on a night page. */
export const INK = { day: "#16121c", night: "#0a0720" } as const;
const PAPER = {
	day: { road: "#ffffff", lane: "#f1ecdf", big: "#ffd52e", centre: "#f0a800", trail: "#14a6ea", stream: "#1f9ae8", roofs: ["#f0ecfa", "#ffc6b0", "#c3e8ff", "#ffe795"] },
	night: { road: "#8279ba", lane: "#5e5593", big: "#b89a5c", centre: "#e3cf8c", trail: "#86d8ff", stream: "#24479a", roofs: ["#3f3178", "#463682", "#37316f", "#4d3376"] },
} as const;

/** A value for each class of road, by how much it matters. */
const byRoad = (data: StreetData, motorway: unknown, main: unknown, middle: unknown, street: unknown, lane: unknown) => ["match", data.roadKind,
	["motorway", "trunk"], motorway, ["motorway_link", "trunk_link", "primary"], main, ["secondary", "tertiary", "primary_link", "secondary_link", "tertiary_link"], middle, "service", lane, street];

/**
 * The width of a road with this much ink on both sides of it, in pixels: its real width close up, and no thinner than can be seen
 * further out. The ink is a pen's: as thick at any zoom, but for the far ones, where it would fill the page.
 */
export function roadWidth(data: StreetData, inked: boolean): unknown {
	const metres = byRoad(data, 16, 13, 11, 8.5, 4), perMetre = (zoom: number) => 73.3 * 2 ** (zoom - 22);
	const least: Record<number, unknown> = { 6: byRoad(data, 1.4, 0.7, 0.4, 0.2, 0), 10: byRoad(data, 2.8, 2, 1.2, 0.3, 0), 12: byRoad(data, 3.6, 3, 2.2, 0.9, 0), 14: byRoad(data, 6, 5, 4, 2.2, 0.4), 16: 0, 22: 0 };
	const ink: Record<number, unknown> = { 6: byRoad(data, 1.6, 0.8, 0.4, 0.2, 0), 10: byRoad(data, 2.4, 1.8, 1.2, 0.5, 0), 12: byRoad(data, 3, 2.6, 1.9, 0.9, 0), 14: byRoad(data, 4.6, 4, 3.2, 2.2, 0.6), 16: byRoad(data, 7.5, 6.5, 5.5, 4.2, 2.2), 22: byRoad(data, 12, 11, 10, 9, 6) };
	const stops = Object.keys(least).map(Number).flatMap(zoom => { const road = ["max", least[zoom], ["*", metres, perMetre(zoom)]]; return [zoom, inked ? ["+", road, ink[zoom]] : road]; });
	return ["interpolate", ["exponential", 2], ["zoom"], ...stops];
}

/** Seen from higher up, as at speed on the open road, the buildings would only be specks between the roads. */
const BLOCKS_FROM = 15.5;
const LAND_KINDS = ["parks", "woods", "sand", "business"] as const;

export function comicLayers(scene: Scene): LookLayer[] {
	const { data, dark, offline, picture } = scene, time = dark ? "night" : "day", ink = INK[time], paper = PAPER[time];
	const print = (name: string) => picture(`${name}-${time}`);
	const streets = { source: "streets" }, round = { "line-cap": "round", "line-join": "round" };
	const inRoads = { ...streets, ...data.roads, type: "line", minzoom: 6 };
	// Bigger roads are drawn over smaller ones, so a main road is not cut by the ink of its side streets.
	const over = { ...round, "line-sort-key": byRoad(data, 4, 3, 2, 1, 0) };
	// Any building keeps its colour, also where two tiles meet in the middle of it. (Online each has a number of its own. The download
	// makes one shape of all that are as high as each other, and does not say how high most houses are.)
	const roof = ["%", ["floor", offline ? ["/", ["to-number", ["get", "height"], 0], 5] : ["/", ["to-number", ["id"], 0], 13]], 4];
	// The ink goes under the water, which covers its inner half: a narrow river keeps its blue.
	const { far, near } = coasts(scene, [
		{ id: "shore", type: "line", ...streets, ...data.water, layout: { "line-join": "round" }, paint: { "line-color": ink, "line-width": byZoom(0, 2, 5, 2.4, 8, 1.8, 12, 2, 16, 6), "line-emissive-strength": 1 } },
		{ id: "water", type: "fill", ...streets, ...data.water, paint: { "fill-pattern": print("water"), "fill-antialias": false, "fill-emissive-strength": 1 } },
	], { "fill-pattern": print("land") });
	return [
		{ id: "ground", type: "background", paint: { "background-pattern": print("land"), "background-emissive-strength": 1 } },
		...far,
		// Everything that covers the land is one layer: each kind has its own dots.
		{ id: "land", type: "fill", ...streets, "source-layer": data.parks["source-layer"], minzoom: 7, filter: ["any", ...LAND_KINDS.map(kind => data[kind].filter)],
			paint: { "fill-pattern": ["case", data.woods.filter, print("wood"), data.sand.filter, print("sand"), data.business.filter, print("town"), print("park")], "fill-antialias": false, "fill-opacity": byZoom(7, 0, 9, 1), "fill-emissive-strength": 1 } },
		{ id: "streams", type: "line", ...streets, ...data.streams, minzoom: 11, layout: round, paint: { "line-color": paper.stream, "line-width": byZoom(11, 0.6, 16, 4), "line-emissive-strength": 1 } },
		...near,
		{ id: "borders", type: "line", source: "world", ...data.borders, maxzoom: 10, paint: { "line-color": ink, "line-width": byZoom(0, 0.6, 5, 1.6), "line-dasharray": [3, 2], "line-emissive-strength": 1 } },
		// A hard black shadow to the lower right, always the same way on the page, so every block stands up off it. (It comes in after the
		// roofs: through half a roof it would be mud.)
		{ id: "shadows", type: "fill", ...streets, ...data.buildings, minzoom: BLOCKS_FROM, paint: { "fill-color": ink, "fill-antialias": false, "fill-opacity": byZoom(BLOCKS_FROM + 0.2, 0, BLOCKS_FROM + 0.7, 1), "fill-translate": byZoom(15, ["literal", [1, 1.5]], 17, ["literal", [4, 6]]), "fill-translate-anchor": "viewport", "fill-emissive-strength": 1 } },
		{ id: "roofs", type: "fill", ...streets, ...data.buildings, minzoom: BLOCKS_FROM, paint: { "fill-opacity": byZoom(BLOCKS_FROM, 0, BLOCKS_FROM + 0.2, 1), "fill-color": ["match", roof, ...paper.roofs.slice(1).flatMap((colour, i) => [i + 1, colour]), paper.roofs[0]], "fill-outline-color": ink, "fill-emissive-strength": 1 } },
		// Somebody is home. (Put out by day: see apply.)
		{ id: "lights", type: "fill", ...streets, ...data.buildings, minzoom: 16, layout: { visibility: dark ? "visible" : "none" }, filter: ["all", data.buildings.filter, ["in", roof, ["literal", offline ? [0, 1, 3] : [1, 3]]]], paint: { "fill-pattern": picture("lights"), "fill-antialias": false, "fill-emissive-strength": 1 } },
		{ id: "road-ink", ...inRoads, layout: over, paint: { "line-color": ink, "line-width": roadWidth(data, true), "line-emissive-strength": 1 } },
		{ id: "roads", ...inRoads, layout: over, paint: { "line-color": byRoad(data, paper.big, paper.road, paper.road, paper.road, paper.lane), "line-width": roadWidth(data, false), "line-emissive-strength": 1 } },
		{ id: "centres", ...inRoads, minzoom: 14.5, filter: ["all", data.roads.filter, ["in", data.roadKind, ["literal", ["motorway", "trunk", "primary", "secondary"]]]], paint: { "line-color": paper.centre, "line-width": byZoom(14.5, 0.6, 17, 2), "line-dasharray": [6, 6], "line-emissive-strength": 1 } },
		// The way the car has come, in a row of printed dots: the faster it went, the bigger. (Dashes with no length and round ends,
		// because a pattern would have to be made ready again each time the trail grows.)
		...["trail", "trail-end"].map(source => ({ id: source, type: "line", source, minzoom: 12, layout: round, paint: { "line-color": paper.trail, "line-width": metresWide(["step", ["get", "speed"], 3.4, 10, 4.4, 20, 5.6], 0, 3), "line-dasharray": [0, 1.7], "line-emissive-strength": 1 } })),
	];
}

/**
 * The names' colours, as far as the map lets them be chosen. Names on water come out in a shade of the water's own colour, darker than it
 * by day and greyer by night, so these are the blues that give a dark name by day and as light a one as there is by night.
 */
const NAMES = {
	day: { colorRoadLabels: INK.day, colorPlaceLabels: INK.day, colorWater: "#0f73f0", ...offlineNames({ road: INK.day, water: "#0b3f8f", edge: "#ffffff" }) },
	night: { colorRoadLabels: "#ffffff", colorPlaceLabels: "#ffffff", colorWater: "#00e5ff", ...offlineNames({ road: "#ffffff", water: "#a6e4ff", edge: INK.night }) },
} as const;
const drawn = layeredLook({ id: "comic", settings: ({ dark }) => ({ ...NAMES_ONLY, ...NAMES[dark ? "night" : "day"] }), layers: comicLayers, pictures: comicPictures });

export const comic: LookStyle = {
	...drawn,
	apply: (map, context) => {
		comicLight.night = context.period === "night";
		drawn.apply(map, context);
		// Hidden, and not only see-through, so by day it is not even made ready.
		const lights = "brava-comic-lights", wanted = comicLight.night ? "visible" : "none";
		if (map.getLayer(lights) && map.getLayoutProperty(lights, "visibility") !== wanted) map.setLayoutProperty(lights, "visibility", wanted);
	},
	createCar: createComicCar,
};
