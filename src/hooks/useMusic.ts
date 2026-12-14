import { useEffect, useRef, useState } from "react";
import type { UseSpotifyReturn } from "./useSpotify";
import type { LocalMusic, LocalTrack } from "./useLocalMusic";
import { trackTitle } from "../lib/localLibrary";

export type MusicSource = "spotify" | "local";
export interface NowPlaying { title: string; artists: string; album: string; art: string; playing: boolean; progressMs: number; durationMs: number; shuffle: boolean; repeat: "off" | "context" | "track" }

/** How long after music on the car starts that a late "Spotify is playing" report is ignored. */
const SETTLE_MS = 5000;

/**
 * One player over both sources. The controls act on whichever played last, and starting one pauses the other.
 * `spotify` is the Spotify hook with its "start playing" calls routed through here, for the library to use.
 */
export function useMusic(spotify: UseSpotifyReturn, local: LocalMusic) {
	const [chosen, setChosen] = useState<MusicSource>("spotify");
	const source: MusicSource = chosen === "local" && local.current ? "local" : "spotify";
	const localStarted = useRef(0);
	const wasPlaying = useRef(false);

	const toSpotify = () => { if (local.playing) void local.pause(); setChosen("spotify"); };
	// Started somewhere else (a phone, say): the controls follow it.
	const spotifyPlaying = !!spotify.track?.isPlaying;
	useEffect(() => {
		const started = spotifyPlaying && !wasPlaying.current;
		wasPlaying.current = spotifyPlaying;
		if (started && source === "local" && Date.now() - localStarted.current > SETTLE_MS) toSpotify();
	}, [spotifyPlaying]); // eslint-disable-line react-hooks/exhaustive-deps

	const startLocal = async (action: () => Promise<void>) => {
		localStarted.current = Date.now();
		setChosen("local");
		// Offline, Spotify cannot be reached to pause it; that must not stop the car's own music.
		if (spotify.track?.isPlaying) await spotify.pause().catch((): void => undefined);
		await action();
	};
	const thenSpotify = <A extends unknown[]>(action: (...args: A) => Promise<void>) => async (...args: A) => { toSpotify(); await action(...args); };

	const track = local.current;
	const isLocal = source === "local";
	const now: NowPlaying | null = isLocal && track ? {
		title: trackTitle(track, local.tags), artists: local.tags[track.path]?.artist ?? "", album: local.tags[track.path]?.album ?? "", art: local.artUrl ?? "",
		playing: local.playing, progressMs: local.progress * 1000, durationMs: local.duration * 1000, shuffle: local.shuffle,
		repeat: local.repeat === "all" ? "context" : local.repeat === "one" ? "track" : "off",
	} : spotify.track ? {
		title: spotify.track.name, artists: spotify.track.artists, album: spotify.track.albumName, art: spotify.track.albumArt,
		playing: spotify.track.isPlaying, progressMs: spotify.track.progressMs, durationMs: spotify.track.durationMs, shuffle: spotify.track.shuffle, repeat: spotify.track.repeat,
	} : null;

	return {
		source,
		now,
		canNext: isLocal ? local.queue.length > 0 || local.repeat === "all" : !!spotify.track,
		play: () => (isLocal ? startLocal(local.play) : spotify.play()),
		pause: () => (isLocal ? local.pause() : spotify.pause()),
		next: () => (isLocal ? startLocal(local.next) : spotify.next()),
		previous: () => (isLocal ? startLocal(local.previous) : spotify.previous()),
		seek: async (positionMs: number) => {
			if (isLocal) local.seek(Math.max(0, positionMs) / 1000);
			else await spotify.seek(positionMs);
		},
		skipBy: async (deltaMs: number) => {
			if (!now) return;
			const target = Math.max(0, Math.min(now.durationMs || now.progressMs + deltaMs, now.progressMs + deltaMs));
			if (isLocal) local.seek(target / 1000);
			else await spotify.seek(target);
		},
		toggleShuffle: async () => { if (isLocal) local.toggleShuffle(); else await spotify.toggleShuffle(); },
		cycleRepeat: async () => { if (isLocal) local.cycleRepeat(); else await spotify.cycleRepeat(); },
		playLocal: (tracks: LocalTrack[], index = 0) => startLocal(() => local.playList(tracks, index)),
		playQueued: (index: number) => startLocal(() => local.jumpTo(index)),
		spotify: { ...spotify, play: thenSpotify(spotify.play), playTrack: thenSpotify(spotify.playTrack), playContext: thenSpotify(spotify.playContext), playLiked: thenSpotify(spotify.playLiked), playSongs: thenSpotify(spotify.playSongs), playEpisodes: thenSpotify(spotify.playEpisodes) } as UseSpotifyReturn,
	};
}
export type Music = ReturnType<typeof useMusic>;
