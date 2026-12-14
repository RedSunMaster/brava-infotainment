import { useEffect, useRef } from "react";
import { validCoordinates } from "../lib/locationSearch";
import type { TripStop } from "../lib/tripStops";

export interface RemoteDestination { id: string; name: string; coords: [number, number]; stops: TripStop[] }
export interface RemoteState { available: boolean; code: string | null; url?: string; error?: string }
export const remoteBridge = () => (window as any).electronRemote as {
	getState: () => Promise<RemoteState>;
	pair: () => Promise<RemoteState>;
	unpair: () => Promise<RemoteState>;
	fetch: () => Promise<unknown>;
	done: (id: string) => Promise<void>;
	sendStats: (body: string) => Promise<boolean>;
	sendLocation: (body: string) => Promise<boolean>;
	sendFog: (body: string) => Promise<boolean>;
	request: (method: "GET" | "PUT" | "DELETE", path: string, body?: string) => Promise<{ ok: boolean; data?: unknown }>;
} | undefined;

const EVERY_MS = 15000;

/**
 * Asks for a destination sent from the phone, at startup and then regularly, while `ready`. `offer` shows it and resolves
 * true once it is on screen; only then is it removed from the relay, so a route that fails is tried again.
 */
export function useRemoteDestination(ready: boolean, offer: (destination: RemoteDestination) => Promise<boolean>) {
	const offerRef = useRef(offer);
	offerRef.current = offer;
	const readyRef = useRef(ready);
	readyRef.current = ready;
	const handled = useRef(new Set<string>());
	useEffect(() => {
		const bridge = remoteBridge();
		if (!ready || !bridge) return;
		let busy = false;
		const check = async () => {
			if (busy) return;
			busy = true;
			try {
				const found = (await bridge.fetch()) as { id?: unknown; name?: unknown; lat?: unknown; lng?: unknown; stops?: { name?: unknown; lat?: unknown; lng?: unknown }[] } | null;
				if (!found || typeof found.id !== "string" || typeof found.name !== "string" || !readyRef.current || handled.current.has(found.id)) return;
				const coords: [number, number] = [Number(found.lng), Number(found.lat)];
				if (!validCoordinates(coords)) return;
				const stops = (found.stops ?? []).map((stop): TripStop => ({ coords: [Number(stop.lng), Number(stop.lat)], name: typeof stop.name === "string" && stop.name ? stop.name : "Stop" })).filter(stop => validCoordinates(stop.coords));
				if (await offerRef.current({ id: found.id, name: found.name, coords, stops })) {
					handled.current.add(found.id);
					await bridge.done(found.id);
				}
			} catch (error) {
				console.warn("[remote] could not offer the destination:", error);
			} finally {
				busy = false;
			}
		};
		void check();
		const timer = window.setInterval((): void => void check(), EVERY_MS);
		return (): void => window.clearInterval(timer);
	}, [ready]);
}
