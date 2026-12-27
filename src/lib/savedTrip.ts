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

/** What was under way when the car was last switched off. The file says so if there is one: the storage can be up to a minute behind it. */
export function tripAtStart(): SavedTrip | null {
	try {
		const raw = tripFiles()?.trip();
		if (raw && JSON.parse(raw)) return parseTrip(raw, Date.now());
	} catch { /* Damaged. */ }
	return readTrip();
}

export function readTrip(): SavedTrip | null {
	try { return parseTrip(localStorage.getItem(KEY), Date.now()); } catch { return null; }
}

export function saveTrip(trip: Omit<SavedTrip, "savedAt">): void {
	keep({ ...trip, savedAt: Date.now() });
}

function keep(trip: SavedTrip | null): void {
	try { if (trip) localStorage.setItem(KEY, JSON.stringify(trip)); else localStorage.removeItem(KEY); } catch { /* The file has it. */ }
	tripFiles()?.saveTrip(JSON.stringify(trip ?? { over: true })).catch((cause: unknown) => console.warn("The trip was not saved:", cause));
}

export function forgetTrip(): void {
	keep(null);
	tripFiles()?.clear().catch((cause: unknown) => console.warn("The trip's route was not deleted:", cause));
}

/** The trip and its route each have a file, on the disk as soon as it changes, so that neither is lost with the power (tripRouteMain.ts). */
const tripFiles = () => (window as any).electronTripRoute as {
	trip: () => string | null; saveTrip: (text: string) => Promise<void>;
	read: () => Promise<string | null>; save: (text: string) => Promise<void>; clear: () => Promise<void>;
} | undefined;

export async function readRouteFile(): Promise<string | null> {
	try { return await tripFiles()?.read() ?? null; } catch { return null; }
}

export function saveRouteFile(text: string): void {
	tripFiles()?.save(text).catch((cause: unknown) => console.warn("The trip's route was not saved:", cause));
}
