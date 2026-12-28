/**
 * Where the map styles (pacmanStyle.ts, looks/) get their streets from: Mapbox's street data while the online map is
 * showing, the downloaded New Zealand map while that is. The two name things differently, so each is described here in the same terms.
 */
import type { ExpressionSpecification, Map as MapboxMap, SourceSpecification } from "mapbox-gl";
import { MAP_MAX_ZOOM, NZ_BBOX, OFFLINE_MAP_SCHEME } from "./offlineMaps";

type Expression = ExpressionSpecification;
interface Part { "source-layer": string; filter: Expression }
export interface StreetData {
	/** The sources to add, by id. */
	sources: Record<string, SourceSpecification>;
	source: string;
	/** Drawn instead of `source` below WORLD_UNTIL: the download has one tile for the whole Earth, and New Zealand alone beyond that. */
	world: string;
	water: Part;
	borders: Part;
	cities: Part;
	/** Roads a car can drive on. */
	roads: Part;
	/** Footpaths, cycleways and farm tracks. */
	paths: Part;
	/** Railways and tramways. */
	rails: Part;
	/** Rivers and streams too narrow to be a shape in `water`. */
	streams: Part;
	/** Parks, playing fields, gardens and other open grass. */
	parks: Part;
	woods: Part;
	farms: Part;
	sand: Part;
	/** Shops, offices and factories. */
	business: Part;
	/** Schools, hospitals and universities. */
	campuses: Part;
	/** Footprints. The download merges neighbouring ones, and has them from zoom 14 or so. */
	buildings: Part;
	/** How tall a building is, in metres (a guess where the data does not say). */
	buildingMetres: Expression;
	/** What kind of road it is, as OpenStreetMap says ("motorway", "primary", "service"); a slip road says so with "_link" online only. */
	roadKind: Expression;
	/** The name of a place or road in English, or its own. */
	name: Expression;
}

const as = (value: unknown) => value as Expression;
const is = (key: string, ...values: (string | number)[]) => as(values.length === 1 ? ["==", ["get", key], values[0]] : ["in", ["get", key], ["literal", values]]);
const either = (...some: Expression[]) => as(["any", ...some]);
const lines = (...rest: Expression[]) => as(["all", ["==", ["geometry-type"], "LineString"], ...rest]);
/** Asked for a shape, a filter has to say either word: a shape of several pieces is a MultiPolygon to some data and a Polygon to other. */
const areas = (...rest: Expression[]) => as(["all", ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false], ...rest]);

const DRIVABLE = ["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link", "street", "street_limited", "service"];
export const WORLD_UNTIL = 7;

const ONLINE = "brava-streets";
const online: StreetData = {
	sources: { [ONLINE]: { type: "vector", url: "mapbox://mapbox.mapbox-streets-v8" } },
	source: ONLINE, world: ONLINE,
	water: { "source-layer": "water", filter: areas() },
	borders: { "source-layer": "admin", filter: as(["all", is("admin_level", 0), is("maritime", "false")]) },
	cities: { "source-layer": "place_label", filter: is("class", "settlement") },
	roads: { "source-layer": "road", filter: lines(is("class", ...DRIVABLE)) },
	paths: { "source-layer": "road", filter: lines(is("class", "path", "pedestrian", "track")) },
	rails: { "source-layer": "road", filter: lines(is("class", "major_rail", "minor_rail", "service_rail")) },
	streams: { "source-layer": "waterway", filter: lines() },
	parks: { "source-layer": "landuse", filter: areas(is("class", "park", "grass", "pitch", "cemetery")) },
	woods: { "source-layer": "landuse", filter: areas(is("class", "wood", "scrub")) },
	farms: { "source-layer": "landuse", filter: areas(is("class", "agriculture")) },
	sand: { "source-layer": "landuse", filter: areas(is("class", "sand")) },
	business: { "source-layer": "landuse", filter: areas(is("class", "commercial_area", "industrial", "facility")) },
	campuses: { "source-layer": "landuse", filter: areas(is("class", "school", "hospital")) },
	buildings: { "source-layer": "building", filter: areas(as(["!=", ["get", "underground"], "true"])) },
	buildingMetres: as(["max", 3, ["coalesce", ["get", "height"], 5]]),
	roadKind: as(["get", "class"]),
	name: as(["coalesce", ["get", "name_en"], ["get", "name"]]),
};

const OFFLINE = "brava-offline-streets", OFFLINE_WORLD = "brava-offline-streets-world";
const TILES = [`${OFFLINE_MAP_SCHEME}://tiles/{z}/{x}/{y}.mvt`];
const offline: StreetData = {
	sources: {
		[OFFLINE]: { type: "vector", tiles: TILES, minzoom: 0, maxzoom: MAP_MAX_ZOOM, bounds: NZ_BBOX },
		[OFFLINE_WORLD]: { type: "vector", tiles: TILES, minzoom: 0, maxzoom: 0 },
	},
	source: OFFLINE, world: OFFLINE_WORLD,
	water: { "source-layer": "water", filter: areas() },
	borders: { "source-layer": "boundaries", filter: is("kind", "country") },
	cities: { "source-layer": "places", filter: is("kind", "locality") },
	// (The shared streets of a housing estate are filed under "other", with what is no road at all.)
	roads: { "source-layer": "roads", filter: lines(either(is("kind", "highway", "major_road", "minor_road"), is("kind_detail", "living_street"))) },
	paths: { "source-layer": "roads", filter: lines(is("kind", "path")) },
	rails: { "source-layer": "roads", filter: lines(is("kind", "rail")) },
	streams: { "source-layer": "water", filter: lines() },
	parks: { "source-layer": "landuse", filter: areas(is("kind", "park", "grass", "pitch", "cemetery", "garden", "playground", "recreation_ground", "golf_course", "nature_reserve", "meadow", "grassland", "dog_park", "village_green", "national_park", "protected_area")) },
	woods: { "source-layer": "landuse", filter: areas(is("kind", "wood", "forest", "scrub")) },
	farms: { "source-layer": "landuse", filter: areas(is("kind", "farmland", "orchard", "vineyard", "allotments")) },
	sand: { "source-layer": "landuse", filter: areas(is("kind", "sand", "beach")) },
	business: { "source-layer": "landuse", filter: areas(is("kind", "commercial", "industrial", "retail", "railway")) },
	campuses: { "source-layer": "landuse", filter: areas(is("kind", "school", "university", "college", "hospital", "kindergarten")) },
	buildings: { "source-layer": "buildings", filter: areas(is("kind", "building")) },
	buildingMetres: as(["max", 3, ["coalesce", ["get", "height"], 5]]),
	roadKind: as(["coalesce", ["get", "kind_detail"], ["get", "kind"]]),
	name: as(["coalesce", ["get", "name:en"], ["get", "name"]]),
};

export const streetData = (isOffline: boolean): StreetData => isOffline ? offline : online;

export function addStreetSources(map: MapboxMap, data: StreetData): void {
	for (const [id, source] of Object.entries(data.sources)) if (!map.getSource(id)) map.addSource(id, source);
}
/** Takes away both maps' sources. Their layers have to be gone first. */
export function removeStreetSources(map: MapboxMap): void {
	for (const id of [ONLINE, OFFLINE, OFFLINE_WORLD]) if (map.getSource(id)) map.removeSource(id);
}

/** Corridor width in metres by kind of road. */
export const ROAD_METRES = (data: StreetData) => as(["match", data.roadKind, "motorway", 16, "trunk", 14, "primary", 12, "secondary", 11, "tertiary", 10, "motorway_link", 8, "trunk_link", 8, "primary_link", 8, "secondary_link", 8, "tertiary_link", 8, "service", 5, 8]);

/** A width in metres (or an expression for one) as pixels: it grows with the zoom so a road keeps its real width. */
export const metresWide = (metres: unknown, extraM = 0, atLeast = 0): Expression => {
	const total = ["+", metres, extraM];
	return as(["interpolate", ["exponential", 2], ["zoom"], 6, ["max", atLeast, ["*", total, 0.0011]], 22, ["max", atLeast, ["*", total, 73.3]]]);
};
/** A value that changes evenly with the zoom: zoom, value, zoom, value... */
export const byZoom = (...stops: unknown[]): Expression => as(["interpolate", ["linear"], ["zoom"], ...stops]);
