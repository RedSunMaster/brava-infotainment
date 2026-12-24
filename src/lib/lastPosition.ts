/**
 * Where the car last was, kept so that it is shown there when it is switched on, while the receiver is still finding satellites.
 * Pure logic, with no storage or map: lastPositionMain.ts keeps the file.
 */
import { MAX_FIX_ERROR_M } from "./gpsDebug";
import { metresBetween } from "./routeLocate";

export interface LastPosition { lng: number; lat: number; heading: number; /** When the fix was taken (ms). */ time: number }

/** The receiver claiming to go faster than this (m/s) is a bad fix. */
export const MAX_SPEED_MS = 70;
/** Driving, the position is written at most this often, and only once the car has moved on. */
const SAVE_EVERY_MS = 5000;
const SAVE_MOVED_M = 25;
/** Standing, it is written again for a smaller move: this is where the car will most likely be switched off. */
const STANDING_MS = 0.5;
const STANDING_MOVED_M = 5;

export interface Fix { mode?: number; lat?: number | null; lon?: number | null; speed?: number | null; err?: number | null }

/** Whether a report from the receiver is a position to be trusted. */
export function usableFix<T extends Fix>(fix: T): fix is T & { lat: number; lon: number } {
	return (fix.mode ?? 0) >= 2 && Number.isFinite(fix.lat) && Number.isFinite(fix.lon)
		&& !(typeof fix.err === "number" && fix.err > MAX_FIX_ERROR_M) && (fix.speed ?? 0) <= MAX_SPEED_MS;
}

/** The position to write for this fix, or null when what is saved is close enough (GPS wander while parked must not wear the disk). */
export function positionToSave(saved: LastPosition | null, fix: Fix, heading: number, now: number): LastPosition | null {
	if (!usableFix(fix)) return null;
	const next: LastPosition = { lng: fix.lon, lat: fix.lat, heading, time: now };
	if (!saved) return next;
	// Not when the clock has been put back: the last write would then look like it is in the future, and nothing would be saved.
	if (now >= saved.time && now - saved.time < SAVE_EVERY_MS) return null;
	const moved = metresBetween([saved.lng, saved.lat], [next.lng, next.lat]);
	return moved >= ((fix.speed ?? 0) < STANDING_MS ? STANDING_MOVED_M : SAVE_MOVED_M) ? next : null;
}

export function parseLastPosition(raw: string | null): LastPosition | null {
	try {
		const value = JSON.parse(raw ?? "null") as Partial<LastPosition> | null;
		if (!value || ![value.lng, value.lat, value.heading, value.time].every(Number.isFinite)) return null;
		return Math.abs(value.lng!) <= 180 && Math.abs(value.lat!) <= 90 ? value as LastPosition : null;
	} catch {
		return null;
	}
}
