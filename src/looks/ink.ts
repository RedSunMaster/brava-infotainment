import { byZoom, metresWide, ROAD_METRES } from "../lib/streetData";
import { brushInk, createBrush } from "./inkCar";
import { bleed, BODY, DRYNESS, forgetMasks, paper, shade, stroke, wash, type Painted, type Shade } from "./inkPaint";
import { coasts, layeredLook, NAMES_ONLY, offlineNames, type LookLayer, type Scene } from "./layeredLook";
import type { LookStyle } from "./types";

/** Black ink on washi by day. At night it is turned round: pale ink on indigo paper, dim enough for a dark car. */
const DAY = {
	// The colour Mapbox works out its names for rivers and seas from is `tint`.
	paper: "#f3ecdc", fibres: 1, park: "#e4e4d0", wood: "#dde0cc", tree: "#a9b09a", water: "#c3d0d3", shore: "#7f959d",
	pencil: "#aca496", pencilBig: "#8d8578", road: "#fdfaf2", border: "#8b8375", hillDark: "#6f7472", hillLight: "#fbf6ea",
	past: ["#b3ada1", "#8f8a81", "#69655f", "#434044"], ink: "#131217", thin: "#38363d", halo: "#6e7177", name: "#2b2826", seaName: "#465f69", tint: "#6f8890", rim: "#faf5e8",
};
const NIGHT: typeof DAY = {
	paper: "#141730", fibres: 0.6, park: "#171d35", wood: "#192137", tree: "#2f3a50", water: "#192c45", shore: "#4a6a88",
	pencil: "#454c74", pencilBig: "#656d98", road: "#20254a", border: "#5a628c", hillDark: "#090b1a", hillLight: "#2b3158",
	past: ["#3d4468", "#525879", "#6b6f88", "#858794"], ink: "#c2bfb5", thin: "#9b9ba0", halo: "#7f86ab", name: "#c9cbdc", seaName: "#7f9fbb", tint: "#7f9fbb", rim: "#141730",
};
const when = (dark: boolean) => dark ? "night" : "day";

/** From roads driven once to those driven all the time: more ink on the brush, and stronger. */
const PAST_STEP = [2, 2, 1, 1];

const kind = (scene: Scene, big: unknown, middle: unknown, small: unknown, service: unknown) =>
	["match", scene.data.roadKind, ["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link"], big, ["secondary", "secondary_link", "tertiary", "tertiary_link"], middle, "service", service, small];
/** A width of `pixels` on screen and `metres` on the ground together. */
const wide = (metres: unknown, pixels: unknown) => ["interpolate", ["exponential", 2], ["zoom"], 6, ["+", pixels, ["*", metres, 0.0011]], 22, ["+", pixels, ["*", metres, 73.3]]];

/** How fast a stretch looks driven: rain keeps the brush wet. */
const pace = ["-", ["get", "speed"], ["*", ["get", "wet"], 10]];
const strokeMetres = ["interpolate", ["linear"], pace, 2.5, 15 / BODY, 12.5, 10.5 / BODY, 22.5, 8 / BODY, 37.5, 6.5 / BODY];

function layers(scene: Scene): LookLayer[] {
	const { data, dark, picture, offline } = scene, look = dark ? NIGHT : DAY, metres = ROAD_METRES(data), night = when(dark);
	const line = (id: string, source: string, paint: Record<string, unknown>, rest: object = {}): LookLayer => ({ id, type: "line", source, layout: { "line-cap": "round", "line-join": "round" }, ...rest, paint: { ...paint, "line-emissive-strength": 1 } });
	const fill = (id: string, part: object, paint: Record<string, unknown>, rest: Record<string, unknown> = {}): LookLayer => ({ id, type: "fill", source: "streets", ...part, ...rest, paint: { ...paint, "fill-emissive-strength": 1 } });
	// Lines too thin for the shape of their ends to show, where round ones would only be more to draw.
	const plain = { layout: {} };
	// Flat ends: round ones would lie over the end of the stretch before, and reach out in front of the brush.
	const flat = { layout: { "line-cap": "butt", "line-join": "round" } };
	const brush = (id: string, source: string) => line(id, source, {
		"line-pattern": ["step", pace, ["image", picture(`stroke-0-${night}`)], ...DRYNESS.slice(1).flatMap((_, i) => [(i + 1) * 5, ["image", picture(`stroke-${i + 1}-${night}`)]])],
		"line-width": wide(strokeMetres, 4),
	}, flat);
	const halo = (id: string, source: string) => line(id, source, {
		"line-pattern": ["image", picture(`bleed-${night}`)], "line-width": wide(["+", 22, ["*", 30, ["get", "wet"]]], 4), "line-opacity": ["+", 0.45, ["*", 0.55, ["get", "wet"]]],
	}, { ...flat, filter: [">", ["get", "wet"], 0] });
	const { far, near } = coasts(scene, [
		fill("water", data.water, { "fill-pattern": picture(`water-${night}`) }),
		line("shore", "streets", { "line-color": look.shore, "line-width": byZoom(0, 0.8, 8, 1.2, 16, 2.2) }, { ...plain, ...data.water }),
	], { "fill-pattern": picture(`paper-${night}`) });
	return [
		{ id: "ground", type: "background", paint: { "background-pattern": picture(`paper-${night}`), "background-emissive-strength": 1 } },
		...far,
		// Hills in a wash, as far in as the mountains matter. The download has no heights.
		...(offline ? [] : [{ id: "hills", type: "hillshade", source: "heights", minzoom: 3, maxzoom: 14, paint: { "hillshade-shadow-color": look.hillDark, "hillshade-highlight-color": look.hillLight, "hillshade-accent-color": look.hillDark, "hillshade-exaggeration": byZoom(3, 0, 5, 0.55, 9, 0.5, 14, 0), "hillshade-emissive-strength": 1 } }]),
		// One layer for both, as each costs time. (They come from the same part of either map.)
		fill("green", { "source-layer": data.parks["source-layer"], filter: ["any", data.parks.filter, data.woods.filter] }, { "fill-pattern": ["case", data.woods.filter, ["image", picture(`wood-${night}`)], ["image", picture(`park-${night}`)]], "fill-opacity": byZoom(9, 0, 12, 1) }, { minzoom: 9, layout: { "fill-sort-key": ["case", data.woods.filter, 1, 0] } }),
		line("streams", "streets", { "line-color": look.shore, "line-opacity": 0.6, "line-width": byZoom(11, 0.5, 16, 3) }, { ...plain, ...data.streams, minzoom: 11 }),
		...near,
		line("borders", "world", { "line-color": look.border, "line-width": 1, "line-dasharray": [4, 3], "line-opacity": byZoom(0, 0.7, 8, 0.7, 10, 0) }, { ...plain, ...data.borders, maxzoom: 10 }),
		// Roads not driven yet: two pencil lines and bare paper between, for the brush to fill.
		line("pencil", "streets", { "line-color": kind(scene, look.pencilBig, look.pencil, look.pencil, look.pencil), "line-width": wide(metres, kind(scene, 2.4, 2, 1.7, 1.3)), "line-opacity": ["interpolate", ["linear"], ["zoom"], 6, kind(scene, 0.8, 0, 0, 0), 11, kind(scene, 1, 0.8, 0.25, 0), 14, kind(scene, 1, 1, 1, 0.6)] }, { ...data.roads, minzoom: 6 }),
		line("bare", "streets", { "line-color": look.road, "line-width": metresWide(metres), "line-opacity": byZoom(13, 0, 14.5, 1) }, { ...data.roads, minzoom: 13 }),
		// Roads driven before, in ink that has dried: fuller and blacker the more they are driven.
		line("past", "past", {
			"line-pattern": ["step", ["get", "w"], ["image", picture(`past-0-${night}`)], ...PAST_STEP.slice(1).flatMap((_, i) => [(i + 1) * 0.25, ["image", picture(`past-${i + 1}-${night}`)]])],
			"line-width": wide(["/", ["+", 6, ["*", 4, ["get", "w"]]], BODY], 3),
		}, flat),
		halo("bleed", "trail"), halo("bleed-end", "trail-end"),
		brush("stroke", "trail"), brush("stroke-end", "trail-end"),
	];
}

function paintAll(): Record<string, Painted> {
	const all: Record<string, Painted> = {};
	for (const look of [DAY, NIGHT]) {
		const add = (name: string, picture: Painted) => { all[`${name}-${when(look === NIGHT)}`] = picture; }, tree = shade(look.tree), bare = shade(look.road);
		add("paper", paper(shade(look.paper), look.fibres));
		add("water", wash(shade(look.water), look === NIGHT ? 6 : 12, 31));
		add("wood", wash(shade(look.wood), 8, 41, tree, 34));
		add("park", wash(shade(look.park), 8, 45, tree, 8));
		add("bleed", bleed(shade(look.halo)));
		DRYNESS.forEach((_, i) => add(`stroke-${i}`, stroke(i, shade(look.ink), shade(look.thin))));
		PAST_STEP.forEach((step, i) => { const old = shade(look.past[i]); add(`past-${i}`, stroke(step, old, [0, 1, 2].map(c => old[c] + (bare[c] - old[c]) * 0.35) as unknown as Shade)); });
	}
	forgetMasks();
	return all;
}
const HILLS = { heights: { type: "raster-dem", url: "mapbox://mapbox.mapbox-terrain-dem-v1", tileSize: 512, maxzoom: 12 } } as const;

const drawn = layeredLook({
	id: "ink", layers, sources: ({ offline }) => offline ? {} : HILLS, pictures: paintAll,
	settings: ({ dark }) => { const { name, tint, seaName, rim } = dark ? NIGHT : DAY; return { ...NAMES_ONLY, colorWater: tint, colorRoadLabels: name, colorPlaceLabels: name, ...offlineNames({ road: name, water: seaName, edge: rim }) }; },
});
export const ink: LookStyle = {
	...drawn,
	apply: (map, context) => {
		brushInk.dark = context.period === "night";
		drawn.apply(map, context);
	},
	createCar: createBrush,
};
