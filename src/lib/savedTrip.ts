import type { TripStop } from "./tripStops";

/** The trip being navigated, kept so that it carries on after the car has been switched off. */
export interface SavedTrip {
	coords: [number, number];
	buildingCoords: [number, number];
	name: string;
	stops: TripStop[];
	savedAt: number;
}

const KEY = "brava-active-trip";
/** A trip older than this was abandoned rather than paused. */
export const TRIP_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const isPoint = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(n => typeof n === "number" && Number.isFinite(n));

// A trip saved before stops had names holds bare positions.
function readStop(value: unknown): TripStop | null {
	if (isPoint(value)) return { coords: value, name: "Stop" };
	const stop = value as Partial<TripStop> | null;
	if (!stop || !isPoint(stop.coords) || typeof stop.name !== "string") return null;
	return { coords: stop.coords, name: stop.name, ...(isPoint(stop.building) ? { building: stop.building } : {}) };
}

export function parseTrip(raw: string | null, now: number): SavedTrip | null {
	try {
		const trip = JSON.parse(raw ?? "null");
		if (!trip || !isPoint(trip.coords) || !isPoint(trip.buildingCoords) || typeof trip.name !== "string") return null;
		if (!Array.isArray(trip.stops) || !(now - trip.savedAt < TRIP_MAX_AGE_MS)) return null;
		const stops = trip.stops.map(readStop);
		return stops.every(Boolean) ? { ...trip, stops } : null;
	} catch {
		return null;
	}
}

export function readTrip(): SavedTrip | null {
	try { return parseTrip(localStorage.getItem(KEY), Date.now()); } catch { return null; }
}

export function saveTrip(trip: Omit<SavedTrip, "savedAt">): void {
	try { localStorage.setItem(KEY, JSON.stringify({ ...trip, savedAt: Date.now() })); } catch { /* The trip just will not be resumed. */ }
}

export function forgetTrip(): void {
	try { localStorage.removeItem(KEY); } catch { /* Nothing to forget. */ }
}
