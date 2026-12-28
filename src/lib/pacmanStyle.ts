import type { LayerSpecification, Map as MapboxMap } from "mapbox-gl";
import { setStyleSettings, type BasemapSettings } from "./basemapSettings";
import { lowestDrawing } from "./mapLooks";
import { addStreetSources, byZoom, metresWide, removeStreetSources, ROAD_METRES, streetData, WORLD_UNTIL } from "./streetData";

/**
 * Pac-Man's look for the map (the game's, and a map style of its own): a black board where the roads are the maze, drawn as black
 * corridors with glowing blue walls, and no names, icons, trees or weather to clutter it. The map keeps its own style (Mapbox
 * Standard, or the downloaded map with no signal): its colours and switches are changed while the look is on and put back
 * afterwards, and the maze is extra layers drawn from the road data.
 */
const WALL_BLUE = "#2323ff";
const BLOCK_BLUE = "#2a2ad8";
const BLACK = "#000000";
const WATER = "#02021a";

/** The Standard style's settings changed while the look is on. */
const LOOK: BasemapSettings = {
	colorLand: BLACK, colorWater: WATER, colorGreenspace: "#03030f", colorCommercial: "#03030f", colorIndustrial: "#03030f", colorMedical: "#03030f", colorEducation: "#03030f",
	colorRoads: BLACK, colorMotorways: BLACK, colorTrunks: BLACK, colorHdRoads: BLACK, roadsBrightness: 0,
	colorBuildings: BLOCK_BLUE, colorAdminBoundaries: BLACK,
	showPlaceLabels: false, showRoadLabels: false, showTransitLabels: false, showPointOfInterestLabels: false, showLandmarkIcons: false, showLandmarkIconLabels: false,
	showAdminBoundaries: false, showPedestrianRoads: false, show3dObjects: false, show3dBuildings: false, show3dTrees: false, show3dLandmarks: false, show3dFacades: false,
};

const BOARD = "brava-pacman-board", GLOW = "brava-pacman-glow", WALLS = "brava-pacman-walls", FLOORS = "brava-pacman-floors";
// Seen from space: coastlines and borders as maze walls, big cities as dots.
const COAST_GLOW = "brava-pacman-coast-glow", COAST = "brava-pacman-coast", BORDERS = "brava-pacman-borders", CITIES = "brava-pacman-cities";
/** The coast from the one tile the download has for the whole Earth (online, one source covers every zoom). */
const WORLD_COAST = "brava-pacman-coast-world";
const LAYERS = [BOARD, COAST_GLOW, COAST, WORLD_COAST, BORDERS, CITIES, GLOW, WALLS, FLOORS] as const;
/** The peach of the arcade's pellets. */
const CITY_COLOUR = "#fab9b0";
/**
 * The world map (coasts, borders, cities) fades out over a long stretch of zoom, and the roads fade in over another that
 * starts before it ends, so one takes over from the other with no jump. The roads are in the tiles from about zoom 6 (the big
 * ones), and are kept at least a hairline thick until their true width is more than that.
 */
const COASTS_UNTIL = 16;
const ROADS_FROM = 6;

export const pacmanStyleOn = (map: MapboxMap): boolean => !!map.getLayer(BOARD);

/** Puts the map into Pac-Man's look (and does nothing more if it already is). */
export function applyPacmanStyle(map: MapboxMap, offline = false): void {
	try {
		setStyleSettings(map, LOOK);
		const data = streetData(offline);
		// Drawn from the other map's data until now.
		if (pacmanStyleOn(map) && !map.getSource(data.source)) removePacmanStyle(map);
		addStreetSources(map, data);
		const below = lowestDrawing(map);
		const add = (layer: Record<string, unknown>) => { if (!map.getLayer(layer.id as string)) map.addLayer({ slot: "middle", ...layer } as LayerSpecification, below); };
		const metres = ROAD_METRES(data);
		// A black board over the map's own land, water and flat building footprints (which the map draws even with its 3D
		// buildings off), so only the maze shows.
		add({ id: BOARD, type: "background", paint: { "background-color": BLACK, "background-emissive-strength": 1 } });
		// The globe, and the world map before the roads: land and sea both black, the coasts and borders drawn as the maze's
		// walls, the big cities as pellets.
		const from = offline ? WORLD_UNTIL : 0;
		const coast = { type: "line", source: data.source, ...data.water, minzoom: from, maxzoom: COASTS_UNTIL, layout: { "line-join": "round" } };
		const coastPaint = { "line-color": WALL_BLUE, "line-width": byZoom(0, 1, 6, 2.2, 12, 2.2), "line-opacity": byZoom(0, 1, 11, 1, 15, 0), "line-emissive-strength": 1 };
		add({ ...coast, id: COAST_GLOW, paint: { "line-color": WALL_BLUE, "line-width": 5, "line-blur": 4, "line-opacity": byZoom(0, 0.3, 11, 0.3, 15, 0), "line-emissive-strength": 1 } });
		add({ ...coast, id: COAST, paint: coastPaint });
		if (offline) add({ ...coast, source: data.world, id: WORLD_COAST, minzoom: 0, maxzoom: WORLD_UNTIL, paint: coastPaint });
		add({ id: BORDERS, type: "line", source: data.world, ...data.borders, maxzoom: COASTS_UNTIL, paint: { "line-color": WALL_BLUE, "line-width": 1.2, "line-dasharray": [2, 2], "line-opacity": byZoom(0, 0.85, 8, 0.85, 12, 0), "line-emissive-strength": 1 } });
		add({ id: CITIES, type: "circle", source: data.source, ...data.cities, maxzoom: COASTS_UNTIL, paint: { "circle-color": CITY_COLOUR, "circle-radius": byZoom(0, 2.4, 6, 4.2), "circle-opacity": byZoom(0, 1, 8, 1, 11, 0), "circle-emissive-strength": 1 } });
		// A soft blue glow, then the walls, then the black floors laid over the walls: every road's floor covers the walls of the
		// roads it meets, so junctions open up instead of being crossed by walls.
		const road = { type: "line", source: data.source, ...data.roads, minzoom: ROADS_FROM, layout: { "line-cap": "round", "line-join": "round" } };
		add({ ...road, id: GLOW, paint: { "line-color": WALL_BLUE, "line-width": metresWide(metres, 7, 2.5), "line-blur": 6, "line-opacity": byZoom(6, 0.2, 10, 0.45), "line-emissive-strength": 1 } });
		add({ ...road, id: WALLS, paint: { "line-color": WALL_BLUE, "line-width": metresWide(metres, 4.4, 1.3), "line-opacity": byZoom(6, 0.6, 10, 1), "line-emissive-strength": 1 } });
		add({ ...road, id: FLOORS, paint: { "line-color": BLACK, "line-width": metresWide(metres), "line-emissive-strength": 1 } });
	} catch (cause) { console.warn("Pac-Man map look could not be applied:", cause); }
}

/** Takes the maze off the map. The basemap's settings are given back by whichever look comes next (see useMapStyle). */
export function removePacmanStyle(map: MapboxMap): void {
	try {
		if (!LAYERS.some(id => map.getLayer(id))) return;
		for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
		removeStreetSources(map);
	} catch (cause) { console.warn("Pac-Man map look could not be removed:", cause); }
}
