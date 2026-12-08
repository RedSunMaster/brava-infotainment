/**
 * Names for where trips start and end, for the phone: "Home → Countdown Hornby". A saved or often-visited place wins; anywhere
 * else is looked up once with Mapbox and remembered. Kept free of imports so the tests can load it on its own.
 */
type LngLat = [number, number];

export interface KnownPlace { name: string; coords: LngLat }

/** A trip's end counts as a known place this close to it: a car park or the street outside. */
export const NAME_NEAR_M = 200;
/** A place found by looking up the spot only counts if it is this close; otherwise the street is used. */
export const POI_NEAR_M = 80;
const CACHE_KEY = "brava-trip-names";
const CACHE_MAX = 800;
/** How many spots are looked up each time, so a long history is named over a few minutes, not all at once. */
export const LOOKUPS_PER_RUN = 8;

export function metres([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
	const rad = Math.PI / 180;
	const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
	return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** The nearest known place within NAME_NEAR_M. Earlier places win a tie, so Home and Work go first in the list. */
export function knownName(point: LngLat, places: readonly KnownPlace[]): string | null {
	let best: KnownPlace | null = null, bestM = NAME_NEAR_M;
	for (const place of places) {
		const away = metres(point, place.coords);
		if (away <= bestM && (!best || away < bestM)) { best = place; bestM = away; }
	}
	return best?.name ?? null;
}

/** Spots about 10 m apart share a looked-up name. */
export const spotKey = ([lng, lat]: LngLat) => `${lng.toFixed(4)},${lat.toFixed(4)}`;

interface Feature { properties?: { name?: string; feature_type?: string; context?: { street?: { name?: string }; neighborhood?: { name?: string }; locality?: { name?: string }; place?: { name?: string } } }; geometry?: { coordinates?: number[] } }

/**
 * The best short name in a Mapbox Search Box reverse lookup: a business or landmark right there, else the street and suburb,
 * else the suburb.
 */
export function nameFromLookup(point: LngLat, features: readonly Feature[]): string | null {
	const at = (f: Feature): LngLat | null => {
		const c = f.geometry?.coordinates;
		return c && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]) ? [c[0], c[1]] : null;
	};
	const poi = features
		.filter((f) => f.properties?.feature_type === "poi" && f.properties.name && at(f) && metres(point, at(f)!) <= POI_NEAR_M)
		.sort((a, b) => metres(point, at(a)!) - metres(point, at(b)!))[0];
	if (poi) return poi.properties!.name!.trim();
	for (const f of features) {
		const context = f.properties?.context;
		const area = context?.neighborhood?.name ?? context?.locality?.name ?? context?.place?.name;
		const street = f.properties?.feature_type === "street" ? f.properties.name : context?.street?.name;
		if (street && area) return `${street.trim()}, ${area.trim()}`;
		if (street) return street.trim();
		if (area) return area.trim();
	}
	return null;
}

export type Lookup = (point: LngLat) => Promise<string | null>;

/** Asks Mapbox what is at a spot. Null when nothing useful is there; throws when Mapbox cannot be reached. */
export function mapboxLookup(token: string): Lookup {
	return async ([lng, lat]) => {
		const url = `https://api.mapbox.com/search/searchbox/v1/reverse?longitude=${lng}&latitude=${lat}&types=poi,address,street,neighborhood,locality&limit=10&language=en&access_token=${encodeURIComponent(token)}`;
		const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
		if (!response.ok) throw new Error(`reverse lookup ${response.status}`);
		const body = (await response.json()) as { features?: Feature[] };
		return nameFromLookup([lng, lat], body.features ?? []);
	};
}

/** Looked-up names by spot. An empty string means Mapbox had nothing, so the spot is not asked about again. */
export type NameCache = Record<string, string>;

export function readNameCache(storage: Pick<Storage, "getItem"> = localStorage): NameCache {
	try {
		const data: unknown = JSON.parse(storage.getItem(CACHE_KEY) ?? "{}");
		if (!data || typeof data !== "object" || Array.isArray(data)) return {};
		return Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value === "string")) as NameCache;
	} catch { return {}; }
}

export function writeNameCache(cache: NameCache, storage: Pick<Storage, "setItem"> = localStorage) {
	const entries = Object.entries(cache);
	try { storage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries.slice(-CACHE_MAX)))); } catch { /* Names are looked up again. */ }
}

/** Longest name shown for a place: about what fits on one line of the phone. */
export const NAME_MAX = 32;

/**
 * A place's name without the rest of its address: "Countdown Hornby, 8 Chappie Place, Hornby, Christchurch 8042, New Zealand"
 * becomes "Countdown Hornby". A house number stays with its street, a street keeps its suburb while that is short, and
 * anything still too long is cut at a word.
 */
export function shortName(text: string): string {
	const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
	if (!parts.length) return text.trim();
	let name = /^\d+[a-z]?$/i.test(parts[0]) && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0];
	if (parts.length === 2 && `${parts[0]}, ${parts[1]}`.length <= NAME_MAX && !/\d/.test(parts[1])) name = `${parts[0]}, ${parts[1]}`;
	if (name.length <= NAME_MAX) return name;
	const cut = name.slice(0, NAME_MAX - 1), space = cut.lastIndexOf(" ");
	return `${(space > NAME_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,.-]+$/, "")}…`;
}

/** A place's name: known first, then looked up. Null while it has not been looked up yet, or nothing was found. */
export function placeName(point: LngLat, places: readonly KnownPlace[], cache: NameCache): string | null {
	const name = knownName(point, places) ?? (cache[spotKey(point)] || null);
	return name && shortName(name);
}

/**
 * Looks up the spots that have no name yet, newest first, at most LOOKUPS_PER_RUN of them. Returns whether any name was
 * added. Stops at the first failure: the car is probably offline, and the rest wait for the next run.
 */
export async function fillNames(points: readonly LngLat[], places: readonly KnownPlace[], cache: NameCache, lookup: Lookup): Promise<boolean> {
	let asked = 0, added = false;
	for (const point of points) {
		if (asked >= LOOKUPS_PER_RUN) break;
		if (knownName(point, places) || spotKey(point) in cache) continue;
		asked++;
		try { cache[spotKey(point)] = (await lookup(point)) ?? ""; added = true; } catch { break; }
	}
	return added;
}

export interface PlaceVisit { name: string; lng: number; lat: number; visits: number; lastAt: number; typicalS: number }

/**
 * Where the car goes most: trip ends gathered into places NAME_NEAR_M across, busiest first. Each place's spot is its first
 * trip's end, so it keeps the same name as the place grows.
 */
export function topPlaces(trips: readonly { start: number; end: number; to: LngLat }[], name: (point: LngLat) => string | null, count = 8): PlaceVisit[] {
	const groups: { at: LngLat; ends: number[]; seconds: number[] }[] = [];
	for (const trip of trips) {
		const group = groups.find((g) => metres(g.at, trip.to) <= NAME_NEAR_M);
		const seconds = Math.max(0, Math.round((trip.end - trip.start) / 1000));
		if (group) { group.ends.push(trip.end); group.seconds.push(seconds); }
		else groups.push({ at: trip.to, ends: [trip.end], seconds: [seconds] });
	}
	return groups
		.filter((g) => g.ends.length >= 2)
		.sort((a, b) => b.ends.length - a.ends.length || Math.max(...b.ends) - Math.max(...a.ends))
		.slice(0, count)
		.map((g) => {
			const sorted = [...g.seconds].sort((a, b) => a - b);
			return { name: name(g.at) ?? "Unnamed place", lng: g.at[0], lat: g.at[1], visits: g.ends.length, lastAt: Math.max(...g.ends), typicalS: sorted[Math.floor(sorted.length / 2)] };
		});
}

/** The spots worth naming, in the order to name them: the newest trips' ends and starts, then the busiest places. */
export function spotsToName(trips: readonly { start: number; end: number; from: LngLat; to: LngLat }[], recent: number): LngLat[] {
	const newest = trips.slice(-recent).reverse();
	const places = topPlaces(trips, () => null).map((p): LngLat => [p.lng, p.lat]);
	return [...newest.flatMap((trip) => [trip.to, trip.from]), ...places];
}
