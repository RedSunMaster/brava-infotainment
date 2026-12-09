/** How music kept on the car appears in the one library, beside what comes from Spotify. */
import type { LocalPlaylist, LocalTrack, TrackTags } from "../hooks/useLocalMusic";
import type { SpotifyQueueItem } from "../hooks/useSpotify";
import type { DownloadSource } from "./offlineLibrary";

/** An image address standing for "the cover inside this file" (see useCover). */
export const COVER_PREFIX = "local:";
export const coverOf = (path: string): string => COVER_PREFIX + path;

type Tags = Record<string, TrackTags>;

export const trackTitle = (track: LocalTrack, tags: Tags): string => tags[track.path]?.title || track.name;

const items = new WeakMap<LocalTrack, { tags: TrackTags | undefined; item: SpotifyQueueItem }>();
/**
 * A song on the car, shaped like a Spotify song so both use the same rows. The same object comes back until the song's
 * tags change, so a memoised row is not rebuilt each render (a downloaded playlist can have well over a thousand songs).
 */
export const localItem = (track: LocalTrack, tags: Tags): SpotifyQueueItem => {
	const known = tags[track.path];
	const cached = items.get(track);
	if (cached && cached.tags === known) return cached.item;
	const item = { id: track.path, uri: "", name: trackTitle(track, tags), artists: known?.artist ?? "", albumArt: coverOf(track.path), durationMs: 0 };
	items.set(track, { tags: known, item });
	return item;
};

export const playlistKey = (playlist: LocalPlaylist): string => playlist.downloadId ?? `${playlist.name}\n${playlist.tracks[0]?.path ?? ""}`;

/** The downloaded copy of a Spotify playlist, album or Liked Songs, if there is one. */
export const findDownload = (playlists: LocalPlaylist[], kind: DownloadSource["kind"], id: string): LocalPlaylist | undefined =>
	playlists.find(p => p.source?.kind === kind && (kind === "liked" || p.source.id === id));

/** Songs on the car whose title, artist, album or file name holds every word searched for. Each song is listed once. */
export function searchLocal(playlists: LocalPlaylist[], tags: Tags, query: string, limit = 20): { tracks: LocalTrack[]; index: number }[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const found: { tracks: LocalTrack[]; index: number }[] = [];
	if (!words.length) return found;
	const seen = new Set<string>();
	for (const playlist of playlists) for (let index = 0; index < playlist.tracks.length && found.length < limit; index++) {
		const track = playlist.tracks[index];
		const text = [track.name, tags[track.path]?.title, tags[track.path]?.artist, tags[track.path]?.album].join(" ").toLowerCase();
		// An imported file and a download of the same song are one result.
		const artist = tags[track.path]?.artist;
		const song = artist ? JSON.stringify([trackTitle(track, tags), artist]).toLowerCase() : track.path;
		if (seen.has(song) || !words.every(word => text.includes(word))) continue;
		seen.add(song);
		found.push({ tracks: playlist.tracks, index });
	}
	return found;
}

/**
 * A song's name with only its letters and digits, lowercased, so "Artist - Title" from Spotify matches the downloaded
 * file's name whatever characters the file name had to leave out. The downloader's song_key does the same.
 */
export const songKey = (text: string): string => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Every song on the car, by songKey of its file name. */
export const songsOnCar = (playlists: LocalPlaylist[]): Set<string> => new Set(playlists.flatMap(p => p.downloading ? [] : p.tracks.map(t => songKey(t.name))));
/** Whether this Spotify song is downloaded on the car. */
export const isOnCar = (onCar: Set<string>, item: { artists: string; name: string }): boolean => !!item.artists && onCar.has(songKey(`${item.artists} - ${item.name}`));
