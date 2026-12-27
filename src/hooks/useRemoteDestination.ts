import { useCallback, useEffect, useRef, useState } from "react";
import { validCoordinates } from "../lib/locationSearch";
import { noRoadThere } from "../lib/offlineMaps";
import type { TripStop } from "../lib/tripStops";

export interface RemoteDestination { id: string; name: string; coords: [number, number]; stops: TripStop[] }
export interface RemoteState { available: boolean; code: string | null; url?: string; error?: string; /** The logbook of the phone last unpaired is on the car, waiting for the next. */ logbookKept?: boolean }
export const remoteBridge = () => (window as any).electronRemote as {
	getState: () => Promise<RemoteState>;
	pair: () => Promise<RemoteState>;
	unpair: () => Promise<RemoteState>;
	fetch: () => Promise<unknown>;
	done: (id: string) => Promise<void>;
	/** The destinations put off until the trip ends: read, added to, and taken off again. `keep` rejects if it is not safely on the disk. */
	kept: () => Promise<unknown[]>;
	keep: (destination: RemoteDestination) => Promise<void>;
	drop: (id: string) => Promise<void>;
	sendStats: (body: string) => Promise<boolean>;
	sendLocation: (body: string) => Promise<boolean>;
	sendFog: (body: string) => Promise<boolean>;
	request: (method: "GET" | "PUT" | "DELETE", path: string, body?: string) => Promise<{ ok: boolean; data?: unknown }>;
} | undefined;

const EVERY_MS = 15000;
/**
 * The last destination dealt with, so one the relay could not be told about is not offered again the next time the car starts.
 * It is the car's, not a driver's, so it is not a "brava-" key (see lib/profiles.ts).
 */
const LAST_KEY = "remote-destination-last";
/** The last one shown on the card, for the same reason. */
const CARD_KEY = "remote-destination-shown";
const recall = (key: string): string => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } };
const remember = (key: string, id: string) => { try { localStorage.setItem(key, id); } catch { /* Remembered until the car is switched off. */ } };

/** What the relay has waiting, or null if it cannot be used. */
function readWaiting(value: unknown): RemoteDestination | null {
	const found = value as { id?: unknown; name?: unknown; lat?: unknown; lng?: unknown; stops?: { name?: unknown; lat?: unknown; lng?: unknown }[] } | null;
	if (!found || typeof found.id !== "string" || typeof found.name !== "string") return null;
	const coords: [number, number] = [Number(found.lng), Number(found.lat)];
	if (!validCoordinates(coords)) return null;
	const stops = (found.stops ?? []).map((stop): TripStop => ({ coords: [Number(stop.lng), Number(stop.lat)], name: typeof stop.name === "string" && stop.name ? stop.name : "Stop" })).filter(stop => validCoordinates(stop.coords));
	return { id: found.id, name: found.name, coords, stops };
}

const isPlace = (value: unknown): value is TripStop => {
	const place = value as TripStop | null;
	return !!place && typeof place.name === "string" && Array.isArray(place.coords) && validCoordinates(place.coords);
};
const isKept = (value: unknown): value is RemoteDestination => isPlace(value) && typeof (value as RemoteDestination).id === "string" && Array.isArray((value as RemoteDestination).stops) && (value as RemoteDestination).stops.every(isPlace);

interface Options {
	/** Nothing else is going on: a destination can be shown with its route. */
	ready: boolean;
	/** Navigating: it goes on a small card instead (`card`). */
	onTrip: boolean;
	/** Shows it with its route; rejects when there is none. `quiet`: it has been tried before, so without a word. */
	offer: (destination: RemoteDestination, how: { autoStart: boolean; quiet: boolean }) => Promise<unknown>;
}

/**
 * Asks for a destination sent from the phone, at startup and then regularly. It stays on the relay until the driver has decided
 * (`settle`), or has put it off until the trip ends (`later`) and it is safely in a file on the car. So the power can go at any
 * moment without losing one, and one already dealt with is known by its id.
 */
export function useRemoteDestination({ ready, onTrip, offer }: Options) {
	const [card, setCard] = useState<RemoteDestination | null>(null);
	const now = useRef({ ready, onTrip, offer });
	now.current = { ready, onTrip, offer };
	const [seen] = useState(() => ({
		settled: new Set([recall(LAST_KEY)]),
		/** Shown on the card, so the driver knows of it: it never starts by itself after that. */
		onCard: new Set([recall(CARD_KEY)]),
		later: new Set<string>(),
		tried: new Set<string>(),
	}));
	const busy = useRef(false);

	const settle = useCallback((id: string) => {
		seen.settled.add(id);
		remember(LAST_KEY, id);
		setCard(shown => shown?.id === id ? null : shown);
		void (async () => {
			try {
				await remoteBridge()?.drop(id);
				await remoteBridge()?.done(id);
			} catch (error) { console.warn("[remote] could not clear the destination:", error); }
		})();
	}, [seen]);
	const later = useCallback((destination: RemoteDestination) => {
		seen.later.add(destination.id);
		setCard(shown => shown?.id === destination.id ? null : shown);
		void (async () => {
			try {
				await remoteBridge()?.keep(destination);
				await remoteBridge()?.done(destination.id);
			} catch (error) { console.warn("[remote] left with the relay until the trip ends:", error); }
		})();
	}, [seen]);

	const active = ready || onTrip;
	useEffect(() => {
		const bridge = remoteBridge();
		if (!active || !bridge) return;
		const show = async (destination: RemoteDestination, autoStart: boolean) => {
			const { id } = destination;
			const quiet = seen.tried.has(id);
			seen.tried.add(id);
			try {
				await now.current.offer(destination, { autoStart, quiet });
				seen.tried.delete(id);
			} catch (error) {
				// There is no road to it, which the driver has just been told. Kept, it would say so at every start.
				if (noRoadThere(error)) settle(id);
				throw error;
			}
		};
		const check = async () => {
			if (busy.current) return;
			busy.current = true;
			try {
				const kept = (await bridge.kept().catch((): unknown[] => [])).filter(isKept).filter(item => !seen.settled.has(item.id));
				// One that did not work last time goes last, and does not hold up a place sent since.
				const next = kept.find(item => !seen.tried.has(item.id)) ?? kept[0];
				if (now.current.ready && next) {
					try { await show(next, false); return; } catch (error) {
						console.warn("[remote] could not offer a kept destination:", error);
						// The driver is reading that there is no road to it. Offering the next place would take that away; it waits for the next check.
						if (noRoadThere(error)) return;
					}
				}
				const found = readWaiting(await bridge.fetch());
				if (!found) return;
				// Still waiting on the relay, so telling it did not work last time.
				if (seen.settled.has(found.id) || kept.some(item => item.id === found.id)) { await bridge.done(found.id); return; }
				if (now.current.onTrip) {
					if (seen.later.has(found.id)) return;
					if (!seen.onCard.has(found.id)) { seen.onCard.add(found.id); remember(CARD_KEY, found.id); }
					setCard(shown => shown?.id === found.id ? shown : found);
				} else if (now.current.ready) await show(found, !seen.onCard.has(found.id));
			} catch (error) {
				console.warn("[remote] could not offer the destination:", error);
			} finally {
				busy.current = false;
			}
		};
		void check();
		const timer = window.setInterval((): void => void check(), EVERY_MS);
		return (): void => window.clearInterval(timer);
	}, [ready, onTrip, seen, settle]);
	return { card, settle, later };
}
