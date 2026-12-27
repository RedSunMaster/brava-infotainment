/**
 * What the car's own music was playing, kept so it is there again after the ignition has been off. Pure logic, with no storage or
 * sound: lastMusicMain.ts keeps the file and useLocalMusic.ts plays.
 */
import type { LocalPlaylist, LocalTrack } from "../hooks/useLocalMusic";
import { playlistKey } from "./localLibrary";
import { shuffled, type RepeatMode } from "./localQueue";

/** Songs are kept as their paths, times in seconds. */
export interface LastMusic {
	/** The playlist's playlistKey; none for a list made up on the spot. */
	playlist?: string;
	song: string;
	/** The song that was coming up. */
	next?: string;
	position: number;
	/** 0 when it was not known yet. */
	duration: number;
	shuffle: boolean;
	repeat: RepeatMode;
}

/** This close to its end a song counts as finished. */
const ENDED_S = 2;

const seconds = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** What was saved, or null if there is nothing or it is not whole. */
export function parseLastMusic(raw: unknown): LastMusic | null {
	const saved = raw as Partial<LastMusic> | null;
	if (!saved || typeof saved !== "object" || !text(saved.song) || !seconds(saved.position) || !seconds(saved.duration)) return null;
	return {
		song: saved.song, position: saved.position, duration: saved.duration,
		shuffle: saved.shuffle === true, repeat: saved.repeat === "all" || saved.repeat === "one" ? saved.repeat : "off",
		...(text(saved.playlist) ? { playlist: saved.playlist } : {}), ...(text(saved.next) ? { next: saved.next } : {}),
	};
}

/**
 * The song and what follows it, from the library as it is now. A song that was deleted since, or had just ended, gives way to the one
 * that was coming up. Null when neither is on the car. A shuffled playlist is shuffled again.
 */
export function bringBack(saved: LastMusic, playlists: LocalPlaylist[]): { song: LocalTrack; position: number; duration: number; list: LocalTrack[]; queue: LocalTrack[] } | null {
	const list = playlists.find(p => playlistKey(p) === saved.playlist)?.tracks;
	const find = (path?: string) => path ? [list ?? [], ...playlists.map(p => p.tracks)].flat().find(track => track.path === path) : undefined;
	const last = find(saved.song);
	const next = find(saved.next);
	const ended = saved.duration > 0 && saved.position >= saved.duration - ENDED_S;
	const song = ended && saved.repeat !== "one" ? next ?? last : last ?? next;
	if (!song) return null;
	const tracks = list ?? [song];
	// A song queued by hand from somewhere else is not in the playlist: that carries on from the one coming up.
	const at = tracks.indexOf(tracks.includes(song) ? song : next!);
	const following = next && next !== song ? [next] : [];
	const rest = (saved.shuffle ? shuffled(tracks) : at < 0 ? [] : tracks.slice(at + 1)).filter(track => track !== song && track !== next);
	const same = song === last && !ended;
	return { song, position: same ? saved.position : 0, duration: same ? saved.duration : 0, list: tracks, queue: [...following, ...rest] };
}
