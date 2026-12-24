import { ipcRenderer } from "electron";
import { DEV_ORIGIN } from "./constants";
import type { LastPosition } from "./lib/lastPosition";

export interface Start {
	/** Where everything (the car, the map, the weather) starts from until there is a fix: where the car last was. */
	position: [number, number];
	heading: number;
	/** Whether the car's last place is known, so it can be shown before the receiver has a fix. */
	known: boolean;
}

/** Read when the screen opens, not once per run: changing profile opens it again, by when the car may have driven a long way. */
export function readStart(): Start {
	let last: LastPosition | null = null;
	try { last = ipcRenderer.sendSync("gps:last-position") as LastPosition | null ?? null; } catch { /* Start from the default place. */ }
	return last ? { position: [last.lng, last.lat], heading: last.heading, known: true } : { position: DEV_ORIGIN, heading: 0, known: false };
}
