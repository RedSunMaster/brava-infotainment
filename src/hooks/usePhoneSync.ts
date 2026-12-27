import { useEffect, useRef, useState } from "react";
import { ipcRenderer } from "electron";
import { remoteBridge } from "./useRemoteDestination";
import { readFamily, sharedHistory, sharedPlaces, sharedTracks, SHARE_PLACES_KEY, SHARE_TRIPS_KEY, type Family } from "../lib/phoneSync";
import { carDistance } from "../lib/carDistance";
import type { Trip } from "../lib/drives";
import { applyPlaceEdit, type PlaceEdit } from "../lib/placeEdits";
import { SERVICE_ID } from "../lib/profiles";
import type { SavedPlaces } from "../lib/savedPlaces";
import type { Favourite } from "../lib/favourites";

const FAMILY_MS = 5 * 60 * 1000;

/** Runs `task` shortly after starting and then regularly, one run at a time. */
export function useEvery(ms: number, task: () => Promise<void>, first = 5000) {
	const taskRef = useRef(task);
	taskRef.current = task;
	useEffect(() => {
		let busy = false;
		const run = async () => {
			if (busy) return;
			busy = true;
			try { await taskRef.current(); } catch (error) { console.warn("[phone] sync failed:", error); } finally { busy = false; }
		};
		const soon = window.setTimeout((): void => void run(), first);
		const timer = window.setInterval((): void => void run(), ms);
		return (): void => { window.clearTimeout(soon); window.clearInterval(timer); };
	}, [ms, first]);
}

interface Options {
	saved: SavedPlaces;
	favourites: readonly Favourite[];
	trips: readonly Trip[];
	tripsLoaded: boolean;
	profiles: readonly { id: string; name: string }[];
	/** The active driver, whose places the phone is changing. */
	profileName: string;
	/** A mechanic's empty history must not replace the owner's on the phone. */
	inService: boolean;
	name: (point: [number, number]) => string | null;
	/** Saved places or favourites were changed from the phone. */
	onPlacesChanged: () => void;
	/** The trip under way, or null when not navigating. */
	readTrip: () => { destination: string; etaMs: number | null } | null;
}

/** Keeps the paired phone's copy of places and trip routes current, and reports arrival time while someone is watching. */
export function usePhoneSync({ saved, favourites, trips, tripsLoaded, profiles, profileName, inService, name, onPlacesChanged, readTrip }: Options): Family | null {
	const [family, setFamily] = useState<Family | null>(null);
	const sent = useRef<Record<string, string>>({});

	/** Sends a document only when it, or the pairing, has changed. */
	const send = async (path: string, value: unknown) => {
		const bridge = remoteBridge();
		const code = bridge && (await bridge.getState()).code;
		if (!bridge || !code) return;
		const body = JSON.stringify(value);
		if (sent.current[path] === code + body) return;
		const reply = value === null ? await bridge.request("DELETE", path) : await bridge.request("PUT", path, body);
		if (reply.ok) sent.current[path] = code + body;
	};

	const sharing = () => localStorage.getItem(SHARE_PLACES_KEY) === "true";
	useEvery(30000, () => send("places", sharing() ? sharedPlaces(saved, favourites) : null));
	useEvery(60000, async () => {
		if (!tripsLoaded || inService) return;
		await send("tracks", localStorage.getItem(SHARE_TRIPS_KEY) === "true" ? sharedTracks(trips) : null);
	});
	useEvery(FAMILY_MS, async () => {
		if (tripsLoaded && !inService) await send("history", sharedHistory(trips, name));
	}, 30000);
	// Only while places are shared: the phone cannot see them otherwise.
	useEvery(30000, async () => {
		const bridge = remoteBridge();
		if (!bridge || !sharing() || !(await bridge.getState()).code) return;
		const reply = await bridge.request("GET", "place-edits");
		const edits = (reply.data as { value?: { items?: PlaceEdit[] } | null } | undefined)?.value?.items ?? [];
		// Another driver's changes wait until it is them driving.
		const mine = edits.filter((edit) => edit.profile === profileName);
		for (const edit of mine) {
			applyPlaceEdit(edit);
			await bridge.request("DELETE", `place-edits?id=${encodeURIComponent(edit.id)}`);
		}
		if (mine.length) onPlacesChanged();
	}, 10000);
	useEvery(FAMILY_MS, async () => {
		const found = await readFamily(profiles, (channel, id) => ipcRenderer.invoke(channel, id), Date.now(), [SERVICE_ID], (sums) => carDistance(localStorage, sums));
		if (found) setFamily(found);
	}, 15000);
	useEvery(20000, async () => {
		const bridge = remoteBridge();
		const trip = readTrip();
		if (!bridge || !trip) return;
		const reply = await bridge.request("GET", "watch");
		if (reply.ok && (reply.data as { expires: number | null }).expires) await bridge.request("PUT", "trip", JSON.stringify(trip));
	});
	// The distance still goes to the logbook when the names are not shared.
	return family && !sharing() ? { ...family, drivers: [] } : family;
}
