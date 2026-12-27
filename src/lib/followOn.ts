import type { NormalizedManeuver } from "./routing";
import { isArrivalType } from "./tripStops";

/** A second turn this close after the first is mentioned with it ("Then, turn right"). */
const THEN_WITHIN_M = 250;

// Manoeuvres with nothing to say when chained ("Then, continue").
// (The offline router numbers its own: 1 to 3 set off, 7 the road changes name, 8 continue. Leaving a roundabout, 27, was said on the way in.)
const MINOR = new Set(["continue", "new name", "notification", "depart", "exit roundabout", "exit rotary", "1", "2", "3", "7", "8", "27"]);

/** The manoeuvre to give along with one `lengthM` before it, because it follows straight after, or null. For the voice and the turn card alike. */
export function followOn<T extends Pick<NormalizedManeuver, "type" | "instruction">>(type: number | string, lengthM: number, next: T | undefined): T | null {
	if (!next || isArrivalType(type) || !(lengthM <= THEN_WITHIN_M)) return null;
	return isArrivalType(next.type) || (next.instruction && !MINOR.has(String(next.type))) ? next : null;
}
