import { useCallback, useEffect, useRef, useState } from "react";
import { ipcRenderer } from "electron";
import { remoteBridge } from "./useRemoteDestination";
import type { Music } from "./useMusic";
import { randomHex } from "../lib/spotifyAccount";

const POLL_MS = 3000;
/** A session left running ends by itself. */
const LONGEST_MS = 4 * 60 * 60 * 1000;

interface Song { uri: string; name: string; artists: string }
interface Request { id: string; type: "search" | "add"; q?: string; uri?: string; name?: string; artists?: string }
interface Answer { id: string; results?: Song[]; error?: string }

export interface PassengerDj {
	/** The address for the QR code, once the relay has the session. */
	link: string | null;
	active: boolean;
	added: Song[];
	error: string;
	start: () => void;
	end: () => void;
}

/**
 * Passengers add songs to the queue from their own phones. The car asks the relay what they want every few seconds, does
 * the searching and adding with the driver's Spotify account, and sends the answers back (see relay/guests.mjs).
 */
export function usePassengerDj(music: Music): PassengerDj {
	const [key, setKey] = useState<string | null>(null);
	const [link, setLink] = useState<string | null>(null);
	const [added, setAdded] = useState<Song[]>([]);
	const [error, setError] = useState("");
	const musicRef = useRef(music);
	musicRef.current = music;
	const addedRef = useRef(added);

	const end = useCallback(() => {
		setKey(null);
		setLink(null);
	}, []);
	const start = useCallback(() => {
		setError("");
		addedRef.current = [];
		setAdded([]);
		setKey(randomHex());
	}, []);

	useEffect(() => {
		if (!key) return;
		let stopped = false, busy = false;
		const began = Date.now();
		// Answers wait here until the relay has taken them; `handled` stops a song being added twice if it has not.
		let answers: Answer[] = [];
		const handled = new Set<string>();

		const answer = async (request: Request): Promise<Answer> => {
			const { source, spotify } = musicRef.current;
			try {
				if (request.type === "search") return { id: request.id, results: (await spotify.findSongs(request.q ?? "")).map(({ uri, name, artists }) => ({ uri, name, artists })) };
				if (source === "local") throw new Error("The car is playing its own music, so songs cannot be added.");
				await spotify.addToQueue(request.uri!);
				addedRef.current = [...addedRef.current, { uri: request.uri!, name: request.name!, artists: request.artists ?? "" }].slice(-20);
				setAdded(addedRef.current);
				return { id: request.id, results: [] };
			} catch (cause) {
				return { id: request.id, error: cause instanceof Error ? cause.message : "The car could not do that." };
			}
		};

		const sync = async () => {
			if (busy || stopped) return;
			if (Date.now() - began > LONGEST_MS) { end(); return; }
			busy = true;
			try {
				const relay = (await remoteBridge()?.getState())?.url;
				const now = musicRef.current.now;
				const sent = answers;
				const reply = (await ipcRenderer.invoke("remote:guests", "PUT", "dj/host", key, JSON.stringify({
					now: now?.playing ? { title: now.title, artists: now.artists } : null, added: addedRef.current, answers: sent,
				}))) as { ok: boolean; data?: { guest: string; requests: Request[] } };
				if (stopped) return;
				if (!relay || !reply.ok || !reply.data) { setError("Passenger DJ needs internet. Trying again…"); return; }
				setError("");
				answers = answers.filter((item) => !sent.includes(item));
				setLink(`${relay}/dj#${reply.data.guest}`);
				for (const request of reply.data.requests) {
					if (handled.has(request.id)) continue;
					handled.add(request.id);
					answers.push(await answer(request));
				}
			} finally { busy = false; }
		};
		void sync();
		const timer = window.setInterval((): void => void sync(), POLL_MS);
		// Ended by the driver, or the player restarting on another account: either way the passengers' session is over.
		return () => { stopped = true; window.clearInterval(timer); void ipcRenderer.invoke("remote:guests", "DELETE", "dj/host", key); };
	}, [key, end]);

	return { link, active: !!key, added, error, start, end };
}
