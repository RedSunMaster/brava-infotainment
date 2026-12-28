/**
 * The map drawn with no signal: the New Zealand map downloaded in Settings (a Protomaps extract, see offlineMapsMain.ts), styled
 * with Protomaps' own light and dark looks. It is put in the Standard style's place as the "basemap" import, so everything the app
 * draws over the map (route, car, fog, clouds) stays where it is, and the rest of the app can keep talking to it as it does to
 * Standard:
 *
 *  - the same settings (`lightPreset`, `showRoadLabels`, `showPlaceLabels`, `showPointOfInterestLabels` and the rest), so the time
 *    of day switches between the light and dark looks and Explore can hide labels under the fog;
 *  - the same featuresets for places (`poi`, `place-labels`), so tapping a place, naming a loop driven round and hiding a label
 *    under the fog all still work. There is no `buildings` one: at the zoom the map is stored to, neighbouring buildings are merged
 *    into one shape, so the destination's building cannot be picked out (Mapbox finds nothing to highlight, and nothing breaks);
 *  - the same slots (`bottom`, `middle`, `top`), so the route is drawn over the roads and under the names.
 *
 * Nothing here needs the internet: tiles, fonts and icons all come from the app's own `bravamap://` addresses.
 */
import { layers as protomapsLayers, namedFlavor } from "@protomaps/basemaps";
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "mapbox-gl";
import { NZ_BBOX, MAP_MAX_ZOOM, OFFLINE_MAP_SCHEME } from "./offlineMaps";

const SOURCE = "protomaps";
/**
 * The download is New Zealand's tiles plus the one tile that covers the whole world at the lowest zoom. The world's land, water and
 * borders are drawn from that tile while zoomed out, so the globe is a whole Earth rather than New Zealand's corner of it.
 */
const WORLD = "protomaps-world";
const WORLD_LAYERS = ["earth", "landcover", "water", "boundaries_country"];
/** Past this zoom the world layers are not drawn (New Zealand has its own detail; elsewhere the one tile is too coarse to look at). */
const WORLD_MAX_ZOOM = 7;
export const OFFLINE_TILES_URL = `${OFFLINE_MAP_SCHEME}://tiles/{z}/{x}/{y}.mvt`;
export const OFFLINE_GLYPHS_URL = `${OFFLINE_MAP_SCHEME}://fonts/{fontstack}/{range}.pbf`;
export const OFFLINE_SPRITE_URL = `${OFFLINE_MAP_SCHEME}://sprites/light`;

type Json = unknown;
const NIGHT: ExpressionSpecification = ["==", ["config", "lightPreset"], "night"];

const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);
const mentionsZoom = (value: Json): boolean => JSON.stringify(value)?.includes('["zoom"]') ?? false;
/** Where a zoom curve's outputs are: interpolate is [op, type, input, stop, out, ...], step is [op, input, out, stop, out, ...]. */
function curveOutputs(value: Json): number[] | null {
	if (!Array.isArray(value) || !same(value[value[0] === "interpolate" ? 2 : 1], ["zoom"])) return null;
	if (value[0] === "interpolate") return value.map((_, i) => i).filter(i => i >= 4 && i % 2 === 0);
	if (value[0] === "step") return value.map((_, i) => i).filter(i => i === 2 || (i > 2 && i % 2 === 0));
	return null;
}
/** A plain array value (a dash pattern, a font list) has to be marked as a literal inside an expression. */
const asExpression = (value: Json): Json => Array.isArray(value) && typeof value[0] !== "string" ? ["literal", value] : value;

/**
 * One paint value that is `light` by day and `dark` at night. A zoom curve has to stay the outermost expression, so when both
 * looks curve over the same zooms the choice is made inside each stop; a curve that cannot be split that way keeps the day look.
 */
export function byPreset(light: Json, dark: Json): Json {
	if (same(light, dark)) return light;
	const outputs = curveOutputs(light);
	if (outputs && Array.isArray(dark) && dark.length === (light as Json[]).length && same(curveOutputs(dark), outputs)
		&& (light as Json[]).every((item, i) => outputs.includes(i) || same(item, dark[i]))) {
		return (light as Json[]).map((item, i) => outputs.includes(i) ? byPreset(item, dark[i]) : item);
	}
	if (mentionsZoom(light) || mentionsZoom(dark)) return light;
	return ["case", NIGHT, asExpression(dark), asExpression(light)];
}

/** `value` (an opacity), made 0 for a label Explore has hidden under the fog (feature state `hide`). */
export function hideable(value: Json = 1): Json {
	const outputs = curveOutputs(value);
	if (outputs) return (value as Json[]).map((item, i) => outputs.includes(i) ? hideable(item) : item);
	return ["case", ["boolean", ["feature-state", "hide"], false], 0, value];
}

/**
 * Protomaps' labels are sized for a desk screen; the car's screen is read from further away. Standard's names are bigger, so the
 * offline ones are scaled up to match.
 */
export const TEXT_SCALE = 1.3;
export function scaled(value: Json = 16, by = TEXT_SCALE): Json {
	const outputs = curveOutputs(value);
	if (outputs) return (value as Json[]).map((item, i) => outputs.includes(i) ? scaled(item, by) : item);
	return typeof value === "number" ? Math.round(value * by * 10) / 10 : ["*", by, value];
}

/** Old-style filters (["in", "kind", ...]) cannot be combined with expressions. */
const legacyFilter = (filter: Json) => Array.isArray(filter) && typeof filter[1] === "string" && ["in", "!in", "==", "!=", "has", "!has", "<", ">", "<=", ">="].includes(filter[0] as string);
/** The two old-style filters the label layers use, as expressions, so they can be. */
function modern(filter: Json): Json {
	if (!legacyFilter(filter)) return filter;
	const [op, key, ...values] = filter as string[];
	if (op === "in") return ["in", ["get", key], ["literal", values]];
	if (op === "==") return ["==", ["get", key], values[0]];
	return filter;
}
function onlyWhen(setting: string, original: Json): Json {
	const filter = modern(original);
	if (legacyFilter(filter)) return filter;
	return filter === undefined ? ["config", setting] : ["all", ["config", setting], filter];
}

/** Which of Standard's label settings switches each label layer. */
function labelSetting(id: string): string | undefined {
	if (id.startsWith("roads_")) return "showRoadLabels";
	if (id.startsWith("places_") || id.startsWith("earth_label") || id.startsWith("water_") || id === "address_label") return "showPlaceLabels";
	if (id === "pois") return "showPointOfInterestLabels";
	return undefined;
}
/**
 * Which of the map styles' own settings colours each name. They are not called what Standard calls its colours, because a style wants
 * other colours on each map, and what it asks of one must not reach the other when they are swapped. Numbers of roads keep their
 * colours: they are printed on a white plate.
 */
function colourSetting(id: string): string | undefined {
	if (id === "roads_shields") return undefined;
	if (id.startsWith("water_")) return "offlineWaterLabels";
	const shown = labelSetting(id);
	return shown === "showRoadLabels" ? "offlineRoadLabels" : shown === "showPlaceLabels" ? "offlinePlaceLabels" : undefined;
}
/** `value`, unless a map style has given `setting` a value of its own. */
const unlessStyled = (setting: string, value: Json, own: Json = ["to-color", ["config", setting], "#000000"]): Json => ["case", ["==", ["config", setting], ""], asExpression(value), own];
const PLACE_LABELS = ["places_locality", "places_subplace", "places_region", "places_country"];
const NAME: ExpressionSpecification = ["coalesce", ["get", "name:en"], ["get", "name"]];

const NO_COLOUR = { default: "", type: "string" as const };
/**
 * Standard's settings this map understands, and the colours of the names (`colourSetting`; "" is Protomaps' own). Mapbox quietly ignores a setting a style does not list, so the others the app sets
 * (3D trees, the Pac-Man colours) simply change nothing here.
 */
const SCHEMA = {
	lightPreset: { default: "day", type: "string" as const, values: ["dawn", "day", "dusk", "night"] },
	showRoadLabels: { default: true, type: "boolean" as const },
	showPlaceLabels: { default: true, type: "boolean" as const },
	showPointOfInterestLabels: { default: true, type: "boolean" as const },
	offlineRoadLabels: NO_COLOUR, offlinePlaceLabels: NO_COLOUR, offlineWaterLabels: NO_COLOUR, offlineLabelHalo: NO_COLOUR,
};

function emissive(type: string): string[] {
	if (type === "symbol") return ["icon-emissive-strength", "text-emissive-strength"];
	if (type === "fill" || type === "line" || type === "background" || type === "circle") return [`${type}-emissive-strength`];
	return [];
}

/** The offline basemap: Protomaps' light look by day and dark at night, with Standard's settings, featuresets and slots. */
export function offlineBasemap(): StyleSpecification {
	const light = protomapsLayers(SOURCE, namedFlavor("light"), { lang: "en" }) as unknown as Record<string, Json>[];
	const dark = protomapsLayers(SOURCE, namedFlavor("dark"), { lang: "en" }) as unknown as Record<string, Json>[];
	const layers: Record<string, Json>[] = [];
	const firstRoad = light.findIndex(layer => String(layer.id).startsWith("roads_"));
	const firstLabel = light.findIndex(layer => layer.type === "symbol");
	light.forEach((layer, index) => {
		if (index === firstRoad) layers.push({ id: "bottom", type: "slot" });
		if (index === firstLabel) layers.push({ id: "middle", type: "slot" });
		const night = dark.find(item => item.id === layer.id) ?? layer;
		const paint: Record<string, Json> = {};
		const lightPaint = (layer.paint ?? {}) as Record<string, Json>, darkPaint = (night.paint ?? {}) as Record<string, Json>;
		for (const key of new Set([...Object.keys(lightPaint), ...Object.keys(darkPaint)])) {
			if (key in lightPaint && key in darkPaint) paint[key] = byPreset(lightPaint[key], darkPaint[key]);
			else paint[key] = lightPaint[key] ?? darkPaint[key];
		}
		// Unlit, like a flat map: Standard's 3D lights (still on the map for the app's own layers) would otherwise darken it.
		for (const key of emissive(String(layer.type))) paint[key] = 1;
		const out: Record<string, Json> = { ...layer, paint };
		if (layer.type === "symbol") {
			const layout = { ...(layer.layout as Record<string, Json> | undefined) };
			if (layout["text-field"] !== undefined) layout["text-size"] = scaled(layout["text-size"]);
			out.layout = layout;
			paint["text-opacity"] = hideable(paint["text-opacity"]);
			paint["icon-opacity"] = hideable(paint["icon-opacity"]);
			const setting = labelSetting(String(layer.id));
			if (setting) out.filter = onlyWhen(setting, layer.filter);
			const colour = colourSetting(String(layer.id));
			if (colour && paint["text-color"] !== undefined) {
				paint["text-color"] = unlessStyled(colour, paint["text-color"]);
				paint["text-halo-color"] = unlessStyled("offlineLabelHalo", paint["text-halo-color"]);
				paint["text-halo-width"] = unlessStyled("offlineLabelHalo", paint["text-halo-width"], 1.6);
			}
		}
		layers.push(out);
	});
	layers.push({ id: "top", type: "slot" });
	const world = WORLD_LAYERS.map(id => layers.find(layer => layer.id === id)).filter((layer): layer is Record<string, Json> => !!layer)
		.map(layer => ({ ...layer, id: `world_${String(layer.id)}`, source: WORLD, maxzoom: WORLD_MAX_ZOOM }));
	layers.splice(layers.findIndex(layer => layer.type !== "background"), 0, ...world);
	return {
		version: 8,
		name: "Brava offline",
		glyphs: OFFLINE_GLYPHS_URL,
		sprite: OFFLINE_SPRITE_URL,
		schema: SCHEMA,
		sources: {
			[SOURCE]: {
				type: "vector", tiles: [OFFLINE_TILES_URL], minzoom: 0, maxzoom: MAP_MAX_ZOOM, bounds: NZ_BBOX,
				attribution: "© OpenStreetMap contributors, Protomaps",
			},
			[WORLD]: { type: "vector", tiles: [OFFLINE_TILES_URL], minzoom: 0, maxzoom: 0 },
		},
		featuresets: {
			poi: { selectors: [{ layer: "pois", properties: { name: NAME, class: ["get", "kind"], group: ["get", "kind"] } }] },
			"place-labels": { selectors: PLACE_LABELS.map(layer => ({ layer, properties: { name: NAME } })) },
		},
		layers: layers as unknown as LayerSpecification[],
	} as unknown as StyleSpecification;
}
