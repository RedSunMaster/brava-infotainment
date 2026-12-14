/**
 * The road soundtrack: what was playing and when, kept per profile. Matched against the trips' routes (which say when the
 * car was where), it answers "what has played along this road?".
 */
import { distanceM, type LngLat } from "./exploration";

export const SOUNDTRACK_KEY = "brava-soundtrack";
export const MAX_PLAYS = 2000;
/** The same song seen again within this long is the same play, not a new one. */
const SAME_PLAY_MS = 30_000;
/** A route passing this close to the tapped spot went along that road. */
const NEAR_M = 60;
/** The song's times and the route's come from different clocks' samples, so allow this much either side. */
const SLACK_MS = 6000;
/** Being away from the spot this long makes the next visit another pass. */
const NEW_PASS_MS = 60_000;

/** One song playing: from `t` until `end` (epoch ms). `uri` is a Spotify URI, or "" when it cannot be replayed. */
export interface Play { t: number; end: number; uri: string; title: string; artists: string }
export interface Heard { uri: string; title: string; artists: string; times: number; last: number }

export function readPlays(storage: Pick<Storage, "getItem">): Play[] {
	try {
		const value = JSON.parse(storage.getItem(SOUNDTRACK_KEY) ?? "[]");
		return Array.isArray(value) ? value.filter((play: Play) => Number.isFinite(play?.t) && Number.isFinite(play.end) && typeof play.title === "string") : [];
	} catch { return []; }
}

/** Records that `song` is playing at `now`. `added` is true when it is a new play rather than the last one carrying on. */
export function notePlay(plays: readonly Play[], now: number, song: { uri: string; title: string; artists: string }): { plays: Play[]; added: boolean } {
	const last = plays[plays.length - 1];
	if (last && last.title === song.title && last.artists === song.artists && now - last.end < SAME_PLAY_MS && now >= last.t)
		return { plays: [...plays.slice(0, -1), { ...last, end: now }], added: false };
	return { plays: [...plays, { t: now, end: now, uri: song.uri, title: song.title, artists: song.artists }].slice(-MAX_PLAYS), added: true };
}

/** When the car was nearest the spot on each pass of one route (flat longitude, latitude, seconds since `start`). */
export function passTimes(track: readonly number[], start: number, spot: LngLat): number[] {
	const east = 111_195 * Math.cos((spot[1] * Math.PI) / 180), north = 111_195;
	const passes: { at: number; d: number; seen: number }[] = [];
	for (let i = 3; i + 2 < track.length; i += 3) {
		// Track points can be far apart, so measure to the line between them.
		const ax = (track[i - 3] - spot[0]) * east, ay = (track[i - 2] - spot[1]) * north;
		const bx = (track[i] - track[i - 3]) * east, by = (track[i + 1] - track[i - 2]) * north;
		const length2 = bx * bx + by * by;
		const along = length2 ? Math.max(0, Math.min(1, -(ax * bx + ay * by) / length2)) : 0;
		const d = distanceM(spot, [track[i - 3] + (track[i] - track[i - 3]) * along, track[i - 2] + (track[i + 1] - track[i - 2]) * along]);
		if (d > NEAR_M) continue;
		const at = start + (track[i - 1] + (track[i + 2] - track[i - 1]) * along) * 1000;
		const last = passes[passes.length - 1];
		if (!last || at - last.seen > NEW_PASS_MS) passes.push({ at, d, seen: at });
		else {
			last.seen = at;
			if (d < last.d) { last.d = d; last.at = at; }
		}
	}
	return passes.map((pass) => pass.at);
}

/** The songs heard passing a spot, most often first, then most recent. */
export function songsAt(plays: readonly Play[], trips: readonly { start: number; track?: number[] }[], spot: LngLat): Heard[] {
	const heard = new Map<string, Heard>();
	for (const trip of trips) {
		if (!trip.track) continue;
		for (const at of passTimes(trip.track, trip.start, spot)) {
			const play = plays.find((item) => item.t - SLACK_MS <= at && item.end + SLACK_MS >= at);
			if (!play) continue;
			const key = `${play.title}\n${play.artists}`;
			const found = heard.get(key);
			if (found) { found.times++; found.last = Math.max(found.last, at); found.uri ||= play.uri; }
			else heard.set(key, { uri: play.uri, title: play.title, artists: play.artists, times: 1, last: at });
		}
	}
	return [...heard.values()].sort((a, b) => b.times - a.times || b.last - a.last);
}
