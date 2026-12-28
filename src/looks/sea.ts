import type { ExpressionSpecification } from "mapbox-gl";
import { byZoom, metresWide, ROAD_METRES, type StreetData } from "../lib/streetData";
import { coasts, layeredLook, NAMES_ONLY, offlineNames, type LookLayer, type Scene } from "./layeredLook";
import { createSubmarine } from "./seaCar";
import { SHEET_RATIO, SHEETS } from "./seaReef";
import type { LookStyle } from "./types";

/**
 * The bottom of the sea. The land is rippled sand in the dark, roads are currents of light, and towns, parks and shops are coral that
 * glows. Real water is the abyss: black, with a faint line of light where the floor drops away.
 */
const ABYSS = "#00060c";

/** One value for each size of road: motorways, main roads, connecting roads, streets, and service lanes. */
export const byRoad = ({ roadKind }: StreetData, ...[motorway, main, connecting, street, lane]: unknown[]): ExpressionSpecification => ["match", roadKind,
	["motorway", "trunk", "motorway_link", "trunk_link"], motorway, ["primary", "secondary", "primary_link", "secondary_link"], main, ["tertiary", "tertiary_link"], connecting, "service", lane, street] as unknown as ExpressionSpecification;

/** Where people live. Both maps say "residential", the online one of its `class`. */
const homes = (offline: boolean) => ["==", ["get", offline ? "kind" : "class"], "residential"];

export function seaLayers(scene: Scene): LookLayer[] {
	const { data, dark, offline, picture } = scene;
	const metres = ROAD_METRES(data), plants = { garden: ["any", data.parks.filter, data.campuses.filter], thicket: data.woods.filter, reef: data.business.filter };
	const road = { type: "line", source: "streets", ...data.roads, minzoom: 6, layout: { "line-cap": "round", "line-join": "round", "line-sort-key": byRoad(data, 5, 4, 3, 2, 1) } };
	const running = ["all", data.roads.filter, ["!=", data.roadKind, "service"]];
	const buildings = { type: "fill", source: "streets", ...data.buildings, minzoom: 14.5 };
	const { far, near } = coasts(scene, [
		{ id: "water", type: "fill", source: "streets", ...data.water, paint: { "fill-color": ABYSS } },
		{ id: "edge", type: "line", source: "streets", ...data.water, layout: { "line-join": "round" }, paint: { "line-color": dark ? "#1f68a8" : "#2f8fd6", "line-width": byZoom(0, 2, 6, 2, 11, 3, 16, 9), "line-blur": byZoom(0, 1.5, 11, 2, 16, 7), "line-opacity": byZoom(0, 0.9, 5, 0.7, 11, 0.6, 16, 0.75) } },
	], { "fill-color": dark ? byZoom(5, "#05252e", 7, "#04212a") : byZoom(5, "#073742", 7, "#052c36") });
	const layers: LookLayer[] = [
		{ id: "floor", type: "background", paint: { "background-pattern": picture("floor") } },
		// Far out the ripples would be as big as towns, so they sink into the dark; and at night all of the floor does.
		{ id: "depth", type: "background", paint: { "background-color": byZoom(5, dark ? "#04252e" : "#073c48", 10, "#02161d"), "background-opacity": dark ? byZoom(9, 0.85, 13, 0.6) : byZoom(9, 0.72, 13, 0) } },
		...far,
		{ type: "fill", source: "streets", "source-layer": data.parks["source-layer"], id: "coral", minzoom: 8, filter: ["any", homes(offline), ...Object.values(plants)],
			layout: { "fill-sort-key": ["case", homes(offline), 0, 1] },
			paint: { "fill-pattern": ["case", ...Object.entries(plants).flatMap(([name, filter]) => [filter, picture(name)]), picture("town")], "fill-opacity": dark ? byZoom(8, 0, 9.5, 0.5, 15, 0.62) : byZoom(8, 0, 9.5, 0.75, 15, 1), "fill-antialias": false } },
		...near,
		{ id: "streams", type: "line", source: "streets", ...data.streams, minzoom: 11, paint: { "line-color": ABYSS, "line-width": byZoom(11, 0.8, 17, 6), "line-opacity": 0.8 } },
		// Rocks: a line of light round each, mostly hidden beneath the rock itself, so it only shows along the top.
		{ ...buildings, id: "rock-edge", type: "line", paint: { "line-color": dark ? "#2a5c66" : "#4a97a1", "line-width": 2.4, "line-translate": [0, -1], "line-translate-anchor": "viewport", "line-opacity": byZoom(14.5, 0, 15.5, 1) } },
		{ ...buildings, id: "rock", paint: { "fill-pattern": picture(dark ? "rock-dark" : "rock"), "fill-opacity": byZoom(14.5, 0, 15.5, 1) } },
		{ id: "towns", type: "symbol", source: "streets", ...data.cities, minzoom: 3, maxzoom: 9.5,
			layout: { "icon-image": picture("colony"), "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": byZoom(3, 0.3, 8, 0.75) }, paint: { "icon-opacity": byZoom(3, 0, 4, 1, 8, 1, 9.5, 0) } },
		// A dark bed each road lies in, which holds the coral back from it, then the current, then its bright middle: a plain line from
		// far off, and near to, water that can be seen to run.
		{ ...road, id: "bed", minzoom: 11, paint: { "line-color": "#02171d", "line-width": metresWide(["match", data.roadKind, "service", 6.5, ["+", metres, 6.5]], 0, 2), "line-opacity": byZoom(11, 0, 13, 0.85) } },
		{ ...road, id: "current", paint: { "line-color": dark ? byRoad(data, "#259c9c", "#1c8389", "#13636c", "#0d4853", "#0a313b") : byRoad(data, "#35c9c6", "#26aab0", "#1a848f", "#135f6c", "#0e404c"), "line-width": metresWide(["match", data.roadKind, "service", 3.2, metres], 0, 1), "line-blur": byZoom(12, 0.2, 16, 1.8, 19, 7), "line-opacity": byZoom(6, 0.7, 10, 1) } },
		{ ...road, id: "core", minzoom: 9, maxzoom: 15, filter: running,
			paint: { "line-color": dark ? byRoad(data, "#bdf3ea", "#8fded7", "#55a9ae", "#2c7780", "#000000") : byRoad(data, "#eafff9", "#b9fbf1", "#7bdad9", "#3a99a4", "#000000"), "line-width": metresWide(["*", metres, 0.24], 0, 0.6), "line-opacity": byZoom(9, 0, 11, 1, 14, 1, 15, 0) } },
		{ ...road, id: "flow", minzoom: 14, filter: running, layout: { ...road.layout, "line-cap": "butt" }, paint: { "line-pattern": byRoad(data, picture("flow-fast"), picture("flow-main"), picture("flow-slow"), picture("flow-slow"), picture("flow-slow")), "line-width": metresWide(metres, 0, 1), "line-opacity": dark ? byZoom(14, 0, 15, 0.6) : byZoom(14, 0, 15, 1) } },
	];
	return layers.map(layer => ({ ...layer, paint: { ...(layer.paint as object), [`${layer.type === "symbol" ? "icon" : layer.type}-emissive-strength`]: 1 } }));
}

export const sea: LookStyle = {
	...layeredLook({
		id: "sea",
		// The map makes the names' dark outline from their own colour: a blue one is the darkest it can be on a bright road.
		settings: () => ({ ...NAMES_ONLY, colorRoadLabels: "#d6ddff", colorPlaceLabels: "#f0dcd2", ...offlineNames({ road: "#d6ddff", place: "#f0dcd2", water: "#6fa9c4", edge: "#02131a" }) }),
		pictures: () => Object.fromEntries(Object.entries(SHEETS).map(([name, draw]) => [name, { data: draw(), pixelRatio: /colony|flow/.test(name) ? 2 : SHEET_RATIO }])),
		layers: seaLayers,
	}),
	createCar: createSubmarine,
};
