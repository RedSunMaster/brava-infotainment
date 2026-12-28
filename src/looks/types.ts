import type { Map as MapboxMap } from "mapbox-gl";
import type { PuckModel } from "../lib/pacmanModel";
import type { TimeOfDay } from "../lib/mapStyle";

/** What a map style is called, and how the rest of the app has to behave while it is on. Plain data: no map, no drawing. */
export interface LookInfo {
	name: string;
	/** What it looks like, shown under the picker. */
	description: string;
	/**
	 * The light the basemap (so its names, mostly: a style covers the ground) is put in: always day or always night, or by the
	 * "clock", day until it is night. "own" leaves the map to the time of day and the weather.
	 */
	light: "day" | "night" | "clock" | "own";
	/** The route line's colour by day and in the dark. It has to stand out from everything in the style. */
	route: readonly [day: string, dark: string];
	/** The colour of the ring that pulses round the car, or null for none (it is always grey while there is no fix). */
	pulse: string | null;
	/** Only ever seen from straight above. */
	topDown?: boolean;
	/** The haze at the horizon, the sky above it, and how many stars there are (0 to 1), by day and at night. Black without it. */
	sky?: readonly [day: Sky, night: Sky];
}
export interface Sky { haze: string; high: string; stars: number }

export interface LookContext { /** The downloaded map is showing, not Mapbox's. */ offline: boolean; period: TimeOfDay }

/** A map style's drawing. */
export interface LookStyle {
	/** Puts the style on the map, or brings it up to date (the time of day, which map it is drawn from). Called often. */
	apply: (map: MapboxMap, context: LookContext) => void;
	/** Takes everything it added off again. The basemap's settings are given back by whichever look comes next (see useMapStyle). */
	remove: (map: MapboxMap) => void;
	isOn: (map: MapboxMap) => boolean;
	/** The car that is drawn instead of the shuttle. */
	createCar: () => PuckModel;
	/** Called about eight times a second while the car is moving, for what follows the car (see lookData.ts for where it is). */
	live?: (map: MapboxMap) => void;
}
