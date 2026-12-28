import type { GameMode } from "./gameModes";
import { circuitInfo } from "../looks/circuitInfo";
import { comicInfo } from "../looks/comicInfo";
import { inkInfo } from "../looks/inkInfo";
import { lavaInfo } from "../looks/lavaInfo";
import { rugInfo } from "../looks/rugInfo";
import { seaInfo } from "../looks/seaInfo";
import { starsInfo } from "../looks/starsInfo";
import { stitchedInfo } from "../looks/stitchedInfo";
import type { LookInfo } from "../looks/types";

/** Map styles: how the map is drawn, whatever game is (or is not) being played. Chosen in Settings → Display, per profile. */
export type MapLook = "default" | "pacman" | "minecraft" | "rug" | "lava" | "stitched" | "ink" | "stars" | "sea" | "circuit" | "comic";

export const LOOK_INFO: Record<MapLook, LookInfo> = {
	default: { name: "Default", description: "The normal map. It follows the time of day and the weather.", light: "own", route: ["#0b5ce6", "#3d8bff"], pulse: "#3b82f6" },
	// Blue is the maze's walls, so neither the route nor the pulse is.
	pacman: { name: "Pac-Man", description: "The arcade maze: black roads with glowing blue walls, no names on the map, and your car as Pac-Man. Always dark. To eat dots as well, choose Pac-Man in Games.", light: "night", route: ["#ff3ea5", "#ff3ea5"], pulse: "#ffcc0d" },
	// Blue is water, and the game's pointer has no pulse.
	minecraft: { name: "Minecraft", description: "The map you hold in the game: one pixel for every block, seen from straight above, with you as the white pointer. No names on the map, and no weather. It dims at night.", light: "day", route: ["#c026d3", "#c026d3"], pulse: null, topDown: true },
	rug: rugInfo, lava: lavaInfo, stitched: stitchedInfo, ink: inkInfo, stars: starsInfo, sea: seaInfo, circuit: circuitInfo, comic: comicInfo,
};
export interface MapLookInfo extends LookInfo { id: MapLook }
export const MAP_LOOKS: readonly MapLookInfo[] = (Object.keys(LOOK_INFO) as MapLook[]).map(id => ({ id, ...LOOK_INFO[id] }));

export const MAP_LOOK_KEY = "brava-map-look";
export const isMapLook = (value: unknown): value is MapLook => MAP_LOOKS.some(look => look.id === value);

/** The style on the map now: the chosen one, except that playing Pac-Man always shows its own board. */
export const shownLook = (chosen: MapLook, game: GameMode): MapLook => game === "pacman" ? "pacman" : chosen;
/** Styles that are only ever seen from straight above. (Pac-Man's is too while the game is played.) */
export const seenFromAbove = (look: MapLook, game: GameMode): boolean => !!LOOK_INFO[look].topDown || game === "pacman";

type Layers = { getLayer: (id: string) => unknown };
/** Whether a layer is part of a style's ground: tapping one is not tapping a place, whatever name its road has. */
export const isLookLayer = (id = ""): boolean => MAP_LOOKS.some(look => id.startsWith(`brava-${look.id}-`));

/** The solid buildings of a style, which hide the traffic behind them like the street it is on. Everything a style has from here up is over the traffic, and under the route. */
export const SOLIDS = "brava-circuit-parts";
/** The app's own drawings on the ground, lowest first. A style's ground goes beneath all of them. */
const DRAWN_ON_GROUND = ["brava-traffic", SOLIDS, "brava-clouds", "brava-clouds-b", "brava-night", "route-alternatives-casing", "brava-heat-lines", "route-alternatives", "route-later", "route-casing", "route", "route-incident", "route-closure", "route-closure-dash"];
export const lowestDrawing = (map: Layers): string | undefined => DRAWN_ON_GROUND.find(id => map.getLayer(id));
/** What one of them goes beneath when it is added after the others. */
export const nextDrawing = (map: Layers, id: string): string | undefined => DRAWN_ON_GROUND.slice(DRAWN_ON_GROUND.indexOf(id) + 1).find(other => map.getLayer(other));
