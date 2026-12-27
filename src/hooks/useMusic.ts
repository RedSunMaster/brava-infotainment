import { useEffect, useRef, useState } from "react";
import { RESUME_KEY, type UseSpotifyReturn } from "./useSpotify";
import type { LocalMusic, LocalTrack } from "./useLocalMusic";
import { songKey, trackTitle } from "../lib/localLibrary";
import { cancelResume, mayResume } from "../lib/spotifyResume";
import { internet } from "../lib/internet";

export type MusicSource = "spotify" | "local";
export interface NowPlaying { title: string; artists: string; album: string; art: string; playing: boolean; progressMs: number; durationMs: number; shuffle: boolean; repeat: "off" | "context" | "track" }

/** How long after music on the car starts that a late "Spotify is playing" report is ignored. */
const SETTLE_MS = 5000;
/** Music on the car waits this long for Spotify to pause. With no signal behind a hotspot, asking it to can hang for minutes. */
const PAUSE_WAIT_MS = 2000;
const resumeWanted = (): boolean => { try { return localStorage.getItem(RESUME_KEY) === "true"; } catch { return false; } };

/**
 * One player over both sources. The controls act on whichever played last, and starting one pauses the other.
 * `spotify` is the Spotify hook with its "start playing" calls routed through here, for the library to use.
 */
export function useMusic(spotify: UseSpotifyReturn, local: LocalMusic) {
	const [chosen, setChosen] = useState<MusicSource>("spotify");
	const source: MusicSource = chosen === "local" && local.current ? "local" : "spotify";
	const localStarted = useRef(0);
	const wasPlaying = useRef(false);

	// Not only when it is playing: a song still being read from the disk would start a moment later, over Spotify.
	const toSpotify = () => { void local.pause(); setChosen("spotify"); };
	// Started somewhere else (a phone, say): the controls follow it.
	const spotifyPlaying = !!spotify.track?.isPlaying;
	useEffect(() => {
		const started = spotifyPlaying && !wasPlaying.current;
		wasPlaying.current = spotifyPlaying;
		if (started && source === "local" && Date.now() - localStarted.current > SETTLE_MS) toSpotify();
	}, [spotifyPlaying]); // Only when Spotify starts or stops, not when the car's own music changes.

	const spotifyInUse = spotifyPlaying && source === "spotify";
	useEffect(() => {
		if (!spotifyInUse) return;
		local.forgetLast();
		return internet.watch();
	}, [spotifyInUse]);
	// The car's own music was what played last before the ignition went off. It is shown paused, or carries on just after launch if
	// "Music on start" says so. Spotify is then not resumed as well, but if it turns out to be playing on a phone, that is followed.
	useEffect(() => {
		if (!local.restored || spotifyPlaying) return;
		setChosen("local");
		if (!mayResume() || !resumeWanted()) return;
		cancelResume();
		void local.play();
	}, [local.restored]);

	const startLocal = async (action: () => Promise<void>) => {
		cancelResume();
		localStarted.current = Date.now();
		setChosen("local");
		// Offline, Spotify cannot be reached to pause it; that must not stop the car's own music.
		if (spotify.track?.isPlaying) {
			const paused = spotify.pause().catch((): void => undefined);
			if (internet.online()) await Promise.race([paused, new Promise(done => setTimeout(done, PAUSE_WAIT_MS))]);
		}
		await action();
	};
	const thenSpotify = <A extends unknown[]>(action: (...args: A) => Promise<void>) => async (...args: A) => { cancelResume(); toSpotify(); await action(...args); };
	/** A control used by hand, so Spotify is no longer resumed by itself after start-up. */
	const byHand = (action: () => Promise<void>) => { cancelResume(); return action(); };
	/** Spotify's queue is not the one playing while the car plays its own music: use the copy on the car, if there is one. */
	const addToQueue: UseSpotifyReturn["addToQueue"] = async (uri, song) => {
		// A song only brought back from last time is not in the way either.
		if (source !== "local" || local.restored) { cancelResume(); await spotify.addToQueue(uri, song); return; }
		const wanted = song?.artists ? songKey(`${song.artists} - ${song.name}`) : "";
		const copy = wanted ? local.playlists.flatMap(list => list.downloading ? [] : list.tracks).find(item => songKey(item.name) === wanted) : undefined;
		if (!copy) throw new Error("The car is playing its own music, so songs cannot be added.");
		local.enqueue(copy);
	};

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
		play: () => (isLocal ? startLocal(local.play) : spotify.play().then(cancelResume)), // Not before: a tap while the player is still starting must not call off the music that would have come by itself.
		pause: () => byHand(isLocal ? local.pause : spotify.pause),
		next: () => (isLocal ? startLocal(local.next) : byHand(spotify.next)),
		previous: () => (isLocal ? startLocal(local.previous) : byHand(spotify.previous)),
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
		spotify: { ...spotify, play: thenSpotify(spotify.play), playTrack: thenSpotify(spotify.playTrack), playContext: thenSpotify(spotify.playContext), playLiked: thenSpotify(spotify.playLiked), playSongs: thenSpotify(spotify.playSongs), playEpisodes: thenSpotify(spotify.playEpisodes), addToQueue } as UseSpotifyReturn,
	};
}
export type Music = ReturnType<typeof useMusic>;
