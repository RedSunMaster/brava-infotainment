/**
 * Explore's list of spots passed with no signal, to look up once there is: "places" for the suburb, town and neighbourhood names
 * (Mapbox), "suburbs" for suburb outlines (Nominatim). Kept in local storage per profile, so a restart before the car is back in
 * signal loses nothing.
 */
import { distanceM, type LngLat } from "./exploration";

export interface PendingLookups { places: LngLat[]; suburbs: LngLat[] }

/** A spot this close to one already waiting would be looked up for nothing (place names are looked up every 400 m anyway). */
const NEAR_M: Record<keyof PendingLookups, number> = { places: 300, suburbs: 800 };
/** At most this many of each: a long drive out of signal keeps every other spot instead, so the whole way is still covered. */
export const PENDING_MAX = 400;

const key = (profileId: string) => `brava-explore-pending:${profileId}`;
const spot = (value: unknown): value is LngLat => Array.isArray(value) && value.length === 2 && value.every(n => typeof n === "number" && Number.isFinite(n));

export function readPending(profileId: string): PendingLookups {
	try {
		const saved = JSON.parse(localStorage.getItem(key(profileId)) ?? "null") as Partial<PendingLookups> | null;
		return { places: Array.isArray(saved?.places) ? saved.places.filter(spot) : [], suburbs: Array.isArray(saved?.suburbs) ? saved.suburbs.filter(spot) : [] };
	} catch { return { places: [], suburbs: [] }; }
}

export function writePending(profileId: string, pending: PendingLookups): void {
	try {
		if (!pending.places.length && !pending.suburbs.length) localStorage.removeItem(key(profileId));
		else localStorage.setItem(key(profileId), JSON.stringify(pending));
	} catch { /* Storage full or blocked: kept until the app closes. */ }
}

/** Adds a spot to look up later. False when one close enough is already waiting. */
export function queueSpot(pending: PendingLookups, kind: keyof PendingLookups, pos: LngLat): boolean {
	const list = pending[kind];
	if (list.some(item => distanceM(item, pos) < NEAR_M[kind])) return false;
	list.push([Number(pos[0].toFixed(5)), Number(pos[1].toFixed(5))]);
	if (list.length > PENDING_MAX) pending[kind] = list.filter((_, i) => i % 2 === 0 || i === list.length - 1);
	return true;
}
