import { byZoom, metresWide, WORLD_UNTIL, type StreetData } from "../lib/streetData";
import { inks, PATCHWORK, rugPictures } from "./rugArt";
import { createToyCar, setBedroomDark } from "./rugCar";
import { coasts, layeredLook, NAMES_ONLY, offlineNames, type LookLayer, type Scene } from "./layeredLook";
import type { LookStyle } from "./types";

/**
 * The road carpet from a child's bedroom floor. The print is flat shapes in cheerful colours; the carpet itself is one see-through
 * picture of its pile laid over all of them.
 */
/** How wide each kind of road is printed, in metres (far wider than it really is), and the least on a small map, in pixels. */
export const RUG_ROADS = { motorway: [25, 4.6], trunk: [22, 4], primary: [19, 3.2], secondary: [17.5, 2.4], tertiary: [16, 1.7], link: [13, 1.4], street: [12.5, 0.8], service: [5.2, 0.2], aisle: [3.6, 0.1] } as const;
/** The pale printed line along each side of a road, in metres. */
const EDGE = 1.7;
/** Roads big enough for a white line down the middle. */
export const LINED = ["motorway", "trunk", "primary", "secondary", "tertiary"] as const;

const byKind = (data: StreetData, part: 0 | 1) => {
	const size = (kind: keyof typeof RUG_ROADS) => RUG_ROADS[kind][part];
	return ["case",
		// The lanes of a car park and people's drives: only just there, or they are a maze of their own beside the road.
		["in", ["coalesce", ["get", "service"], ["get", "type"], ""], ["literal", ["parking_aisle", "driveway", "drive_through", "drive-through", "service:parking_aisle", "service:driveway", "service:drive_through"]]], size("aisle"),
		["match", data.roadKind, ...LINED.flatMap(kind => [kind, size(kind)]), ["motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"], size("link"), "service", size("service"), size("street")]];
};
/** As wide as printed on the street, thinning to its least number of pixels on the map of the region, and half that on the country's. */
const printed = (data: StreetData, extraM = 0, extra = 0) => {
	const metres = ["+", byKind(data, 0), extraM], least = ["+", byKind(data, 1), ["min", extra, ["*", byKind(data, 1), 1.2]]];
	return ["interpolate", ["exponential", 2], ["zoom"], 6, ["*", least, 0.5], 10, least, 17, ["*", metres, 73.3 / 32], 22, ["*", metres, 73.3]];
};
/** The bigger road is printed over the smaller. */
const importance = (data: StreetData) => ["match", data.roadKind, "motorway", 6, "trunk", 5, "primary", 4, "secondary", 3, "tertiary", 2, "service", 0, 1];

export const layers = (scene: Scene): LookLayer[] => {
	const { data, dark, offline } = scene, ink = inks(dark);
	setBedroomDark(dark);
	const picture = (name: string) => scene.picture(dark && name !== "pile" ? `${name}-night` : name);
	const line = { type: "line", source: "streets", layout: { "line-cap": "round", "line-join": "round" } };
	// The download's one tile of the whole world has a rough coast, which its roads would run out to sea over.
	const road = { ...line, ...data.roads, minzoom: offline ? WORLD_UNTIL : 5, layout: { ...line.layout, "line-sort-key": importance(data) } };
	const colourOf = ["match", ["%", ["to-number", ["id"], 0], ink.houses.length], ...ink.houses.slice(1).flatMap((colour, i) => [i + 1, colour]), ink.houses[0]];
	// Little pictures lying flat, turned with the ground, so many metres across.
	const stamp = { type: "symbol", source: "streets", layout: { "icon-rotation-alignment": "map", "icon-pitch-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-padding": 0 } };
	// Only paint can change between day and night, so these are one picture made darker, not two.
	const dimmed = { "icon-color-brightness-max": dark ? 0.55 : 1, "icon-emissive-strength": 1 };
	const wideAs = (metres: number, pictureWide: number) => ["interpolate", ["exponential", 2], ["zoom"], 15, (metres * 73.3) / 128 / pictureWide, 20, (metres * 73.3) / 4 / pictureWide];
	const grounds = [[data.woods, "wood"], [data.parks, "park"], [data.farms, "field"], [data.sand, "sand"], [data.campuses, "campus"], [data.business, "yard"]] as const;
	// The rim goes under the water, so only its outer half shows, and never the joins inside a lake that comes in pieces.
	const { far, near } = coasts(scene, [
		{ ...line, ...data.water, id: "rim", paint: { "line-color": ink.rim, "line-width": byZoom(0, 1.5, 6, 3.5, 11, 4, 17, 14), "line-emissive-strength": 1 } },
		{ type: "fill", source: "streets", ...data.water, id: "water", paint: { "fill-pattern": picture("water"), "fill-emissive-strength": 1 } },
	], { "fill-color": ink.ground });
	return [
		{ id: "ground", type: "background", paint: { "background-color": ink.ground, "background-emissive-strength": 1 } },
		...far,
		{ id: "land", type: "fill", source: "streets", "source-layer": "landuse", minzoom: 5, filter: ["any", ...grounds.map(([part]) => part.filter)], paint: { "fill-pattern": ["case", ...grounds.slice(0, -1).flatMap(([part, name]) => [part.filter, picture(name)]), picture("yard")], "fill-emissive-strength": 1 } },
		{ ...line, ...data.streams, id: "streams", minzoom: 11, paint: { "line-color": ink.water, "line-width": byZoom(10, 0.8, 14, 2.5, 18, 12), "line-emissive-strength": 1 } },
		...near,
		{ id: "houses", type: "fill", source: "streets", ...data.buildings, minzoom: 14, paint: { ...(offline ? { "fill-pattern": ["step", ["zoom"], ...PATCHWORK.flatMap(zoom => [zoom, picture(`houses-${zoom}`)]).slice(1)] } : { "fill-color": colourOf }), "fill-emissive-strength": 1, "fill-opacity": byZoom(14, 0, 15, 0.6, 16.2, 1) } },
		{ ...line, ...data.buildings, id: "eaves", minzoom: 15.8, paint: { "line-color": ink.outline, "line-width": byZoom(16, 0.9, 18, 3), "line-opacity": byZoom(15.8, 0, 16.2, 1), "line-emissive-strength": 1 } },
		{ id: "track", type: "line", source: "streets", ...data.rails, minzoom: 9, paint: { "line-pattern": picture("track"), "line-width": byZoom(9, 2, 13, 5, 16, 12, 19, 40), "line-emissive-strength": 1 } },
		{ ...road, id: "edges", paint: { "line-color": ink.edge, "line-width": printed(data, 2 * EDGE, 3), "line-emissive-strength": 1 } },
		{ ...road, id: "roads", paint: { "line-color": ink.road, "line-width": printed(data), "line-emissive-strength": 1 } },
		{ ...line, ...data.roads, id: "dashes", minzoom: 14, filter: ["all", data.roads.filter, ["in", data.roadKind, ["literal", LINED]]], layout: {}, paint: { "line-color": ink.dash, "line-dasharray": [3.2, 3.2], "line-width": metresWide(1.3), "line-opacity": byZoom(14.4, 0, 15.6, 1), "line-emissive-strength": 1 } },
		// Only Mapbox's own data has houses one by one, and says where people cross. Hundreds of little pictures cost too much on the
		// move, so crossings show at town speeds, and houses get their doors and windows as the car stops.
		...(offline ? [] : [
			{ ...stamp, ...data.buildings, id: "fronts", minzoom: 17.05, filter: ["all", data.buildings.filter, ["in", ["get", "type"], ["literal", ["house", "detached", "residential", "building", "terrace", "semidetached_house", "bungalow"]]], ["<", data.buildingMetres, 7]], layout: { ...stamp.layout, "icon-image": scene.picture("house"), "icon-size": wideAs(9, 24) }, paint: { "icon-opacity": byZoom(17.05, 0, 17.2, 0.95), ...dimmed } },
			{ ...stamp, id: "zebras", "source-layer": "structure", minzoom: 16.6, filter: ["==", ["get", "class"], "crosswalk"], layout: { ...stamp.layout, "icon-image": scene.picture("zebra"), "icon-size": wideAs(13, 48), "icon-rotate": ["+", ["get", "direction"], 90] }, paint: { "icon-opacity": byZoom(16.6, 0, 16.8, 1), ...dimmed } },
		]),
		{ id: "pile", type: "background", paint: { "background-pattern": picture("pile"), "background-opacity": dark ? 0.6 : 1, "background-emissive-strength": 1 } },
	];
};

export const rug: LookStyle = {
	...layeredLook({
		id: "rug", layers, pictures: rugPictures,
		settings: ({ dark }) => ({ ...NAMES_ONLY, ...offlineNames(dark ? { road: "#e6e8ee", water: "#a9cfe8", edge: "#1b202c" } : { road: "#33363e", water: "#1d5f8f", edge: "#f8f3e6" }) }),
	}),
	createCar: createToyCar,
};
