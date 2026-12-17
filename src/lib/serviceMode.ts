/**
 * Service mode: for handing the car to a mechanic or a WOF tester. The car switches to an empty "Service" profile (so
 * saved places, favourites, trip history and the explored map are not on show), music and phone notifications are hidden,
 * and settings stay shut until the owner's PIN is typed. Meanwhile the car keeps its own log of how far, how fast and
 * how long it was driven. Electron also saves the active session and owner settings to disk before handover.
 */
export const PIN_LENGTH = 4;
/** Wrong PINs in a row before the keypad waits. */
export const PIN_TRIES = 5;
export const PIN_WAIT_MS = 30_000;

/** Where the distance log is checkpointed while service mode is on. */
export const SERVICE_LOG_KEY = "brava-service-log";
/** The last finished visit, shown in Settings and when unlocking. */
export const SERVICE_LAST_KEY = "brava-service-last";

export interface ServiceSession { pin: string; salt: string; startedAt: number; returnTo: string }
export interface ServiceLog { distanceM: number; maxSpeedMs: number; last: { lng: number; lat: number; t: number } | null }
export interface ServiceVisit { startedAt: number; endedAt: number; distanceM: number; maxSpeedMs: number }

export const validPin = (pin: string): boolean => new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
export const newSalt = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/**
 * A salted hash of the PIN, so it is not stored as typed. Four digits cannot be kept secret from someone with the
 * storage anyway; this only keeps the PIN from being read off at a glance.
 */
export function hashPin(pin: string, salt: string): string {
	let h1 = 0x811c9dc5, h2 = 0x01000193;
	const text = `${salt}:${pin}`;
	for (let round = 0; round < 64; round++) {
		for (let i = 0; i < text.length; i++) {
			const c = text.charCodeAt(i);
			h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
			h2 = Math.imul(h2 ^ (c + round), 0x5bd1e995) >>> 0;
		}
	}
	return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function validSession(value: unknown): value is ServiceSession {
	const s = value as ServiceSession | null;
	return !!s && typeof s.pin === "string" && typeof s.salt === "string" && Number.isFinite(s.startedAt) && typeof s.returnTo === "string" && s.returnTo.length > 0;
}

export const EMPTY_LOG: ServiceLog = { distanceM: 0, maxSpeedMs: 0, last: null };

export function readLog(text: string | null): ServiceLog {
	try {
		const log = JSON.parse(text ?? "null") as ServiceLog | null;
		if (log && Number.isFinite(log.distanceM) && Number.isFinite(log.maxSpeedMs)) return { distanceM: log.distanceM, maxSpeedMs: log.maxSpeedMs, last: log.last && Number.isFinite(log.last.t) ? log.last : null };
	} catch { /* Start again from nothing. */ }
	return EMPTY_LOG;
}

export function readVisit(text: string | null): ServiceVisit | null {
	try {
		const visit = JSON.parse(text ?? "null") as ServiceVisit | null;
		if (visit && [visit.startedAt, visit.endedAt, visit.distanceM, visit.maxSpeedMs].every(Number.isFinite)) return visit;
	} catch { /* None kept. */ }
	return null;
}

/** Faster than this between two fixes is a GPS jump, not driving. */
const MAX_SPEED_MS = 70;
/** Below this the car is taken to be standing still, and GPS wander is not counted. */
const MOVING_MS = 1.5;
/** A gap in fixes longer than this is bridged in a straight line, up to GAP_MAX_S. */
const GAP_S = 5;
const GAP_MAX_S = 600;

function metres(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
	const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
	return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** Adds one real GPS fix (`t` in ms) to the log. */
export function addFix(log: ServiceLog, pos: readonly [number, number], speedMs: number, t: number): ServiceLog {
	const here = { lng: pos[0], lat: pos[1], t };
	if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1]) || !Number.isFinite(t)) return log;
	const maxSpeedMs = Number.isFinite(speedMs) && speedMs <= MAX_SPEED_MS ? Math.max(log.maxSpeedMs, speedMs) : log.maxSpeedMs;
	if (!log.last || t <= log.last.t) return { ...log, maxSpeedMs, last: log.last && t <= log.last.t ? log.last : here };
	const seconds = (t - log.last.t) / 1000, step = metres(log.last, here);
	const plausible = seconds <= GAP_MAX_S && step / seconds <= MAX_SPEED_MS;
	const moving = speedMs >= MOVING_MS || (seconds > GAP_S && step > 30);
	return { distanceM: log.distanceM + (plausible && moving ? step : 0), maxSpeedMs, last: here };
}

const span = (ms: number) => { const minutes = Math.max(0, Math.round(ms / 60000)); return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`; };
export const distanceText = (metresDriven: number) => `${(metresDriven / 1000).toFixed(metresDriven < 100_000 ? 1 : 0)} km`;

/** One line about a visit, e.g. "Driven 7.4 km, top speed 82 km/h, over 2 h 05 min". */
export function visitSummary(visit: ServiceVisit): string {
	const top = Math.round(visit.maxSpeedMs * 3.6);
	return `Driven ${distanceText(visit.distanceM)}${top > 0 ? `, top speed ${top} km/h` : ""}, over ${span(visit.endedAt - visit.startedAt)}`;
}
