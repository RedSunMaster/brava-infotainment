import { useEffect, useRef } from "react";
import type { Music } from "./useMusic";
import type { LocalMusic } from "./useLocalMusic";
import { notePlay, readPlays, SOUNDTRACK_KEY, type Play } from "../lib/soundtrack";

const EVERY_MS = 5000;
/** Longer than this is a podcast or an audiobook, which is not part of a soundtrack. */
const LONGEST_SONG_MS = 20 * 60 * 1000;
/** A song carrying on is saved this often; a new one at once. */
const SAVE_MS = 30_000;

/** Notes what is playing while the car is driving, for the road soundtrack. */
export function useSoundtrack(music: Music, local: LocalMusic, driving: boolean) {
	const ref = useRef({ music, local, driving });
	ref.current = { music, local, driving };
	useEffect(() => {
		let plays: Play[] = readPlays(localStorage);
		let saved = 0;
		const timer = window.setInterval(() => {
			const { music, local, driving } = ref.current;
			const now = music.now;
			if (!driving || !now?.playing || now.durationMs > LONGEST_SONG_MS) return;
			const id = music.spotify.track?.id;
			const uri = music.source === "local" ? local.current?.path ?? "" : id ? `spotify:track:${id}` : "";
			const noted = notePlay(plays, Date.now(), { uri, title: now.title, artists: now.artists });
			plays = noted.plays;
			if (!noted.added && Date.now() - saved < SAVE_MS) return;
			saved = Date.now();
			try { localStorage.setItem(SOUNDTRACK_KEY, JSON.stringify(plays)); } catch { /* Out of space: kept for this drive only. */ }
		}, EVERY_MS);
		return () => window.clearInterval(timer);
	}, []);
}
