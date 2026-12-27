/** What the car shares with the paired phone beyond its stats and position, shaped for the relay (relay/extras.mjs). */
import { computeStreaks } from "./driveChallenges";
import { driveStats, readTrips, type Trip } from "./drives";
import type { SavedPlaces } from "./savedPlaces";
import type { Favourite } from "./favourites";

/** Off unless this driver turns it on: trip routes show where the car has been. */
export const SHARE_TRIPS_KEY = "brava-phone-share-trips";
/** Off unless turned on: saved places include home and work, and the leaderboard names every driver. */
export const SHARE_PLACES_KEY = "brava-phone-share-places";
/** The Wi-Fi network the phone's music picks are downloaded on; empty means downloading them is off. */
export const MUSIC_NETWORK_KEY = "brava-phone-music-network";
/** A computer without Wi-Fi control (not the car) downloads on any connection. */
export const ANY_NETWORK = "*";

const TRIPS_SENT = 30;
const POINTS_PER_TRIP = 300;
/** How many trips, without their routes, the phone's trip list and trip log can go back through: all the car keeps. */
export const HISTORY_SENT = 1000;
/** The relay refuses more than 150,000 characters. */
const HISTORY_CHARS = 149000;

export function sharedPlaces(saved: SavedPlaces, favourites: readonly Favourite[]) {
	const out = (id: string, label: string, item: { name: string; coords: [number, number] }, marker: string) => ({ id, label, name: item.name, lat: item.coords[1], lng: item.coords[0], marker });
	return {
		places: [
			...(saved.home ? [out("home", "Home", saved.home, saved.home.marker ?? "🏠")] : []),
			...(saved.work ? [out("work", "Work", saved.work, saved.work.marker ?? "💼")] : []),
			...favourites.map((item) => out(item.id, "", item, item.marker)),
		],
	};
}

/** The newest trips that still have a route, thinned to a size worth sending. */
export function sharedTracks(trips: readonly Trip[]) {
	return {
		trips: trips.filter((trip) => trip.track).slice(-TRIPS_SENT).reverse().map((trip) => {
			const track = trip.track!;
			const step = Math.max(1, Math.ceil(track.length / 3 / POINTS_PER_TRIP));
			const kept: number[] = [];
			for (let i = 0; i < track.length; i += 3) if ((i / 3) % step === 0 || i === track.length - 3) kept.push(track[i], track[i + 1], track[i + 2]);
			return { start: trip.start, distanceM: trip.distanceM, track: kept };
		}),
	};
}

/**
 * Every trip as a summary, newest first, and when the oldest one the car keeps started, so the phone can say how far back its
 * trip log goes. Names are left off the oldest trips if there is no room for them: a missing trip would be worse.
 */
export function sharedHistory(trips: readonly Trip[], name: (point: [number, number]) => string | null) {
	const kept = trips.slice(-HISTORY_SENT).reverse();
	const bare = kept.map((trip) => ({ start: trip.start, end: trip.end, distanceM: Math.round(trip.distanceM), movingS: Math.round(trip.movingS), score: trip.score }));
	let left = HISTORY_CHARS - JSON.stringify({ oldest: trips[0]?.start, trips: bare }).length;
	return {
		oldest: trips[0]?.start,
		trips: bare.map((trip, i) => {
			const names = { fromName: name(kept[i].from)?.slice(0, 40) ?? null, toName: name(kept[i].to)?.slice(0, 40) ?? null };
			left -= JSON.stringify(names).length;
			return left >= 0 ? { ...trip, ...names } : trip;
		}),
	};
}

export interface Driver { name: string; weekM: number; weekScore: number | null; streakDays: number; pacman: number }

export function driverRow(name: string, trips: readonly Trip[], pacman: number, now: number): Driver {
	const { week } = driveStats(trips, now);
	return { name, weekM: week.distanceM, weekScore: week.averageScore, streakDays: computeStreaks(trips, now).days, pacman };
}

export interface Family { drivers: Driver[]; carDistanceM: number }

/**
 * Every driver's line for the leaderboard, and the distance recorded by all of them together (what the phone's logbook
 * counts the odometer with). Null if any history cannot be read, so a short total is never sent. Trips under the ids in
 * `distanceOnly` (the Service profile) count towards the distance but are not a driver.
 */
export async function readFamily(profiles: readonly { id: string; name: string }[], invoke: (channel: string, id: string) => Promise<unknown>, now: number, distanceOnly: readonly string[] = [], total: (sums: Readonly<Record<string, number>>) => number = (sums) => Object.values(sums).reduce((sum, metres) => sum + metres, 0)): Promise<Family | null> {
	const drivers: Driver[] = [];
	const sums: Record<string, number> = {};
	for (const { id, name } of profiles) {
		const drives = (await invoke("drives:load", id)) as { status: string; data?: unknown };
		if (drives.status === "error") return null;
		const trips = readTrips(drives.data);
		const game = (await invoke("pacman:load", id)) as { status: string; data?: { score?: unknown } };
		drivers.push(driverRow(name, trips, Number(game.data?.score) || 0, now));
		sums[id] = trips.reduce((sum, trip) => sum + trip.distanceM, 0);
	}
	for (const id of distanceOnly) {
		const drives = (await invoke("drives:load", id)) as { status: string; data?: unknown };
		if (drives.status === "error") return null;
		sums[id] = readTrips(drives.data).reduce((sum, trip) => sum + trip.distanceM, 0);
	}
	return { drivers, carDistanceM: total(sums) };
}
