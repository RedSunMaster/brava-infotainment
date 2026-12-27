/**
 * How far the car has been recorded driving, by every driver together, which the logbook's odometer counts on from. It only
 * ever goes up: adding up the trips now kept would stand still once old ones are dropped, and fall when a history is cleared
 * or a driver removed, and the service reminders would then come late or never.
 *
 * `counted` is how much of each driver's saved trips the total already holds, so a trip is counted once even if the power
 * goes between the trip and this total being saved.
 */
import type { StorageLike } from "./profiles";

/** Shared by every profile (see SHARED_KEYS). */
export const CAR_DISTANCE_KEY = "brava-car-distance";
interface CarDistance { totalM: number; counted: Record<string, number> }

const good = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

function read(storage: StorageLike): CarDistance | null {
	try {
		const saved = JSON.parse(storage.getItem(CAR_DISTANCE_KEY) ?? "null") as Partial<CarDistance> | null;
		if (!saved || !good(saved.totalM) || !saved.counted || typeof saved.counted !== "object") return null;
		return { totalM: saved.totalM, counted: Object.fromEntries(Object.entries(saved.counted).filter(([, metres]) => good(metres))) };
	} catch { return null; }
}
function write(storage: StorageLike, saved: CarDistance): void {
	try { storage.setItem(CAR_DISTANCE_KEY, JSON.stringify(saved)); } catch { /* Storage full: what is missing is added at the next look. */ }
}

type Trips = readonly { distanceM: number }[];
export const metresOf = (trips: Trips): number => trips.reduce((sum, trip) => sum + trip.distanceM, 0);

/**
 * One driver's trips have been read or added to: `had` were there, `added` are new, and `kept` are those saved from now on
 * (old ones are dropped). Does nothing until `carDistance` has started the total, which will count these trips itself.
 */
export function countTrips(storage: StorageLike, id: string, had: Trips, added: Trips, kept: Trips): void {
	const saved = read(storage);
	if (!saved) return;
	saved.totalM += Math.max(0, metresOf(had) - (saved.counted[id] ?? 0)) + metresOf(added);
	saved.counted[id] = metresOf(kept);
	write(storage, saved);
}

/**
 * The car's total, given what every driver's saved trips now add up to (all of them, or the total would start short). The
 * first time, that sum is where it starts. A sum lower than last time takes nothing off.
 */
export function carDistance(storage: StorageLike, sums: Readonly<Record<string, number>>): number {
	const saved = read(storage) ?? { totalM: 0, counted: {} };
	let changed = false;
	for (const [id, metres] of Object.entries(sums)) {
		const before = saved.counted[id] ?? 0;
		if (metres <= before) continue;
		saved.totalM += metres - before;
		saved.counted[id] = metres;
		changed = true;
	}
	if (changed || !read(storage)) write(storage, saved);
	return saved.totalM;
}
