import { useCallback, useRef } from "react";
import { useEvery } from "./usePhoneSync";
import type { Trip } from "../lib/drives";
import type { SavedPlaces } from "../lib/savedPlaces";
import type { Favourite } from "../lib/favourites";
import { readFrequentPlaces } from "../lib/frequentPlaces";
import { fillNames, mapboxLookup, placeName, readNameCache, spotsToName, writeNameCache, type KnownPlace } from "../lib/tripNames";

/** How many of the newest trips are named for the phone (carStats sends 20). */
const RECENT = 30;

/** Home and Work first, then favourites, then places navigated to before. */
export function knownPlaces(saved: SavedPlaces, favourites: readonly Favourite[]): KnownPlace[] {
	return [
		...(saved.home ? [{ name: "Home", coords: saved.home.coords }] : []),
		...(saved.work ? [{ name: "Work", coords: saved.work.coords }] : []),
		...favourites.map((f) => ({ name: f.name, coords: f.coords })),
		...readFrequentPlaces().map((f) => ({ name: f.name, coords: f.coords })),
	];
}

/** Names where trips start and end, looking up a few new spots each minute while the car is online. */
export function useTripNames(trips: readonly Trip[], saved: SavedPlaces, favourites: readonly Favourite[], token: string | undefined) {
	const cache = useRef(readNameCache());
	const known = useRef<KnownPlace[]>([]);
	known.current = knownPlaces(saved, favourites);
	useEvery(60000, async () => {
		if (!token || !navigator.onLine || !trips.length) return;
		if (await fillNames(spotsToName(trips, RECENT), known.current, cache.current, mapboxLookup(token))) writeNameCache(cache.current);
	}, 10000);
	return useCallback((point: [number, number]) => placeName(point, known.current, cache.current), []);
}
