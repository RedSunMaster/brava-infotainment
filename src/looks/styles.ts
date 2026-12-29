import type { MapLook } from "../lib/mapLooks";
import { createPointer } from "../lib/minecraftPointer";
import { applyMinecraftStyle, minecraftStyleOn, removeMinecraftStyle } from "../lib/minecraftStyle";
import { createPacman } from "../lib/pacmanModel";
import { applyPacmanStyle, pacmanStyleOn, removePacmanStyle } from "../lib/pacmanStyle";
import { circuit } from "./circuit";
import { comic } from "./comic";
import { ink } from "./ink";
import { lava } from "./lava";
import { rug } from "./rug";
import { sea } from "./sea";
import { stars } from "./stars";
import { stitched } from "./stitched";
import type { LookStyle } from "./types";

/** How each map style is drawn, and its car. (Default is the map as it comes, with the car chosen for it: see mapCars.ts.) */
export const LOOK_STYLES: Record<Exclude<MapLook, "default">, LookStyle> = {
	pacman: { apply: (map, { offline }) => applyPacmanStyle(map, offline), remove: removePacmanStyle, isOn: pacmanStyleOn, createCar: createPacman },
	minecraft: { apply: (map, { offline, period }) => applyMinecraftStyle(map, offline, period), remove: removeMinecraftStyle, isOn: minecraftStyleOn, createCar: createPointer },
	rug, lava, stitched, ink, stars, sea, circuit, comic,
};
export const lookStyle = (look: MapLook): LookStyle | null => look === "default" ? null : LOOK_STYLES[look];
