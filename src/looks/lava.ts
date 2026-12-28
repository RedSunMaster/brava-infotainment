import type { Map as MapboxMap } from "mapbox-gl";
import { byZoom, metresWide, ROAD_METRES } from "../lib/streetData";
import { createLavaCar } from "./lavaCar";
import { lavaPictures } from "./lavaPictures";
import { coasts, layeredLook, NAMES_ONLY, offlineNames, patternByZoom, type LookLayer, type Scene } from "./layeredLook";
import { carNow } from "./lookData";
import type { LookStyle } from "./types";

/**
 * The floor is lava: slowly cooled crust with glowing cracks, molten rock for water, and roads of pale stone slabs that are the only safe
 * way through. Where a road meets the lava it has a hot rim, and that flares up as the car goes faster.
 */
const PREFIX = "brava-lava-";

/** The speeds (metres per second) at which the rim goes up a step: about 30, 60 and 90 km/h. It only goes down again a little below them. */
export const FLARE_FROM = [8, 16.5, 25] as const;
const STEADY_MS = 1.2;
export function flareStep(speedMs: number, now: number): number {
	let step = FLARE_FROM.filter(from => speedMs >= from).length;
	if (step < now && speedMs > FLARE_FROM[now - 1] - STEADY_MS) step = now;
	return step;
}
/** At most two changes a second. */
export const FLARE_EVERY_MS = 600;
const EASE = { duration: 900, delay: 0 };

/**
 * The rim, and the glow outside it, at each step. Only what is the same for every road may change while driving: a width that depends on the
 * kind of road would have all the roads on the map built again. So both are bands beside the road (`line-gap-width`), and the bands get wider.
 */
const RIM = { day: ["#f5741a", "#ff8a22", "#ffa22e", "#ffc04a"], night: ["#b9500f", "#cf6414", "#e07c1d", "#ee9630"] } as const;
const RIM_WIDE = [2.2, 2.7, 3.3, 4], GLOW_WIDE = [4, 6.5, 9.5, 13], GLOW_BRIGHT = [0.4, 0.55, 0.68, 0.8];
const grown = (px: number) => byZoom(6, px * 0.28, 10, px * 0.42, 13, px * 0.55, 16.5, px, 19, px * 2.6);
export const flarePaint = (step: number, dark: boolean) => ({
	rim: { "line-color": RIM[dark ? "night" : "day"][step], "line-width": grown(RIM_WIDE[step]) },
	glow: { "line-width": grown(GLOW_WIDE[step]), "line-blur": grown(GLOW_WIDE[step] * 0.75), "line-opacity": byZoom(9, 0, 12, GLOW_BRIGHT[step] * (dark ? 0.75 : 1)) },
});

/** Below this zoom a road is too thin for its slabs to show: it is a plain pale line. */
const SLABS_FROM = 15;

// The one map has one car, so there is one step. A style put on half way through a drive starts from it as well.
let step = 0, changedAt = 0;
let isDark = false;

/** What shows through the crust, and how much of the crust there is. */
const UNDER = "#0a0706", CRUST = byZoom(5, 1, 8, 0.5, 14.3, 0.5, 15.7, 1);
export function layers(scene: Scene): LookLayer[] {
	const { data, dark, picture } = scene;
	const pattern = (name: string) => picture(dark ? `${name}-dark` : name);
	const metres = ROAD_METRES(data), flare = flarePaint(step, dark);
	isDark = dark;
	const road = { type: "line", source: "streets", ...data.roads, minzoom: 6, layout: { "line-cap": "round", "line-join": "round" } };
	const roof = { type: "fill", source: "streets", ...data.buildings, minzoom: 14.5 };
	// The open sea is a calmer picture than a river. The river's starts out dimmed, so the change from one to the other is no jump in brightness.
	const { far, near } = coasts(scene, [{ id: "molten", type: "fill", source: "streets", ...data.water, paint: { "fill-pattern": patternByZoom(pattern("sea"), [13, pattern("molten")]), "fill-opacity": byZoom(12.99, 1, 13, 0.72, 15.5, 1), "fill-emissive-strength": 1 } }],
		{ "fill-color": UNDER }, { "fill-pattern": pattern("crust"), "fill-opacity": CRUST });
	return [
		// The cracks are dimmer on a map of the region, where they are about as wide as the roads are.
		{ id: "under", type: "background", maxzoom: 15.8, paint: { "background-color": UNDER, "background-emissive-strength": 1 } },
		{ id: "crust", type: "background", paint: { "background-pattern": pattern("crust"), "background-opacity": CRUST, "background-emissive-strength": 1 } },
		...far,
		// Parks have cooled for longest: black, with their cracks nearly out.
		{ id: "parks", type: "fill", source: "streets", "source-layer": data.parks["source-layer"], filter: ["any", data.parks.filter, data.woods.filter], minzoom: 7, paint: { "fill-pattern": pattern("cold"), "fill-opacity": byZoom(7, 0, 9, 0.6, 13, 1), "fill-antialias": false, "fill-emissive-strength": 1 } },
		...near,
		{ id: "streams", type: "line", source: "streets", ...data.streams, minzoom: 12, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": dark ? "#a8480c" : "#f07a18", "line-width": byZoom(12, 0.8, 15, 2.5, 18, 8), "line-emissive-strength": 1 } },
		// Footpaths are stepping stones.
		{ id: "steps", type: "line", source: "streets", ...data.paths, minzoom: 15, layout: { "line-cap": "round" }, paint: { "line-color": dark ? "#4d4743" : "#6e6661", "line-width": byZoom(15, 2, 18, 8), "line-dasharray": [0, 1.7], "line-opacity": byZoom(15, 0, 15.6, 1), "line-emissive-strength": 1 } },
		// Buildings are blocks of basalt: a dark side, and the top lifted off it. It costs far less than real 3D.
		{ ...roof, id: "walls", paint: { "fill-color": "#120b0a", "fill-outline-color": dark ? "#40150a" : "#6a240c", "fill-opacity": byZoom(14.5, 0, 15.2, 1), "fill-emissive-strength": 1 } },
		{ ...roof, id: "roofs", paint: { "fill-pattern": pattern("columns"), "fill-opacity": byZoom(14.5, 0, 15.2, 1), "fill-translate": byZoom(15, ["literal", [0, -1]], 18, ["literal", [0, -9]]), "fill-translate-anchor": "viewport", "fill-emissive-strength": 1 } },
		{ ...road, id: "glow", minzoom: 9, filter: ["all", data.roads.filter, ["!=", data.roadKind, "service"]], paint: { "line-color": dark ? "#c24a0a" : "#ff6510", "line-gap-width": metresWide(metres), "line-emissive-strength": 1, ...flare.glow, "line-width-transition": EASE, "line-blur-transition": EASE, "line-opacity-transition": EASE } },
		// A driveway's rim is see-through, so its pieces must not overlap: no round ends.
		{ ...road, id: "rim", layout: { "line-cap": ["match", data.roadKind, "service", "butt", "round"], "line-join": "round" }, paint: { "line-gap-width": metresWide(metres), "line-opacity": byZoom(6, 0.7, 10, ["match", data.roadKind, "service", 0.5, 1]), "line-emissive-strength": 1, ...flare.rim, "line-width-transition": EASE, "line-color-transition": EASE } },
		{ ...road, id: "road-far", maxzoom: SLABS_FROM, paint: { "line-color": dark ? byZoom(10, "#a88f72", 14, "#8a7968", SLABS_FROM, "#5f5853") : byZoom(10, "#f3d9b4", 14, "#c4ae97", SLABS_FROM, "#716a64"), "line-width": metresWide(metres, 1, 0.9), "line-emissive-strength": 1 } },
		{ ...road, id: "road", minzoom: SLABS_FROM, paint: { "line-pattern": pattern("slabs"), "line-width": metresWide(metres, 1), "line-emissive-strength": 1 } },
	];
}

function live(map: MapboxMap): void {
	const next = flareStep(carNow.speedMs, step), now = performance.now();
	if (next === step || now - changedAt < FLARE_EVERY_MS || !map.getLayer(`${PREFIX}rim`)) return;
	step = next; changedAt = now;
	for (const [layer, paint] of Object.entries(flarePaint(step, isDark))) for (const [key, value] of Object.entries(paint)) map.setPaintProperty(PREFIX + layer, key as never, value as never);
}

export const lava: LookStyle = {
	...layeredLook({
		id: "lava", layers, pictures: lavaPictures,
		settings: ({ dark }) => ({ ...NAMES_ONLY, colorRoadLabels: "#fff3e0", colorPlaceLabels: "#fff3e0", colorWater: "#ffffff", ...offlineNames({ road: dark ? "#e6d3b4" : "#fff3e0", water: dark ? "#e6d3b4" : "#fff3e0", edge: "#140a07" }) }),
	}),
	live, createCar: createLavaCar,
};
