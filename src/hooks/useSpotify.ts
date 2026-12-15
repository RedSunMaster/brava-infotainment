import { useCallback, useEffect, useRef, useState } from "react";
import { masterVolume } from "./useMasterVolume";
import { appScale } from "../lib/masterVolume";
import { playLikedSelection, loadLikedUris, playSelectedWithShuffle, restartsSong, playAfterSkip } from "../lib/spotifySelection";
import { isLeftover, pastPlayerIds, rememberPlayerId } from "../lib/spotifyLeftover";
import { jumpMethod, skipsTo, splitQueue, stepToQueued } from "../lib/queueSplit";
import { activeAccount, claimAccessToken, generateChallenge, generateVerifier, EXPIRY_KEY, SCOPES, SCOPE_KEY, TOKEN_KEY, accounts, saveAccount } from "../lib/spotifyAccount";
import { inProgress, parseAudiobooks, parseEpisodes, parseShows, playBody, type SpotifyEpisode, type SpotifyShow } from "../lib/spotifyShows";
export type { SpotifyEpisode, SpotifyShow } from "../lib/spotifyShows";

// Use SPOTIFY_CLIENT_ID — set this in your .env (no NEXT_PUBLIC_ prefix in Electron)
const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID!;
/** The name the car's own Spotify player (spotifyd or librespot) registers under; see SPOTIFY_PLAYER.md. */
const CAR_DEVICE_NAME = (process.env.SPOTIFY_DEVICE_NAME || "Brava").toLowerCase();
const REDIRECT_URI = "myapp://callback"; // must match Spotify dashboard exactly

const VERIFIER_KEY = "spotify_code_verifier";
const REFRESH_KEY = "spotify_refresh_token"; // web fallback only

// ─── Web Playback SDK typings (minimal) ───────────────────────────────────────
interface SpotifyPlayer {
	addListener(event: string, cb: (state: any) => void): void;
	getCurrentState(): Promise<any | null>;
	getVolume(): Promise<number>;
	setVolume(volume: number): Promise<void>;
	resume(): Promise<void>;
	pause(): Promise<void>;
	nextTrack(): Promise<void>;
	previousTrack(): Promise<void>;
	seek(positionMs: number): Promise<void>;
	connect(): Promise<boolean>;
	disconnect(): void;
}
declare global {
	interface Window {
		Spotify?: { Player: new (opts: { name: string; getOAuthToken: (cb: (token: string) => void) => void; volume?: number }) => SpotifyPlayer };
		onSpotifyWebPlaybackSDKReady?: () => void;
	}
}

// ─── Token helpers ────────────────────────────────────────────────────────────

function getStoredToken(): string | null {
	claimAccessToken();
	const token = localStorage.getItem(TOKEN_KEY);
	const expiry = localStorage.getItem(EXPIRY_KEY);
	if (!token || !expiry) return null;
	if (Date.now() > parseInt(expiry, 10)) {
		localStorage.removeItem(TOKEN_KEY);
		localStorage.removeItem(EXPIRY_KEY);
		return null;
	}
	return token;
}

// The refresh token lives in the main process, encrypted; the renderer only asks for it.
async function readRefreshToken(account = activeAccount()): Promise<string | null> {
	const ipc = getIpc();
	if (ipc) return (await ipc.invoke("spotify-refresh-get", account)) ?? null;
	return localStorage.getItem(REFRESH_KEY);
}
async function saveRefreshToken(token: string | null, account = activeAccount()): Promise<void> {
	const ipc = getIpc();
	if (ipc) await ipc.invoke("spotify-refresh-set", token, account);
	else if (token) localStorage.setItem(REFRESH_KEY, token);
	else localStorage.removeItem(REFRESH_KEY);
}

/** One renewal at a time: Spotify may replace the refresh token on every use, so two at once would break it. */
let renewal: Promise<string | null> | null = null;
let renewalAccount = "";
/** True when the last renewal failed for a reason that may pass (no network yet at boot, a server error). */
let renewalRetryable = false;
/** Swaps the saved refresh token for a new access token. Resolves null if there is none or it was refused. */
function renewAccessToken(): Promise<string | null> {
	// The profile can change while this runs: everything here belongs to the account it started for.
	const account = activeAccount();
	if (renewal && renewalAccount === account) return renewal;
	renewalRetryable = false;
	renewalAccount = account;
	renewal = (async () => {
		const refresh = await readRefreshToken(account);
		if (!refresh) return null;
		try {
			const res = await fetch("https://accounts.spotify.com/api/token", {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({ client_id: CLIENT_ID, grant_type: "refresh_token", refresh_token: refresh }),
			});
			const data = await res.json().catch((): null => null);
			if (res.ok && data?.access_token) {
				if (data.refresh_token) await saveRefreshToken(data.refresh_token, account);
				if (activeAccount() !== account) return null;
				storeToken(data.access_token, data.expires_in, data.scope);
				return data.access_token as string;
			}
			// Spotify said no (revoked or expired): forget it so the next connect starts clean.
			if (res.status === 400 && data?.error === "invalid_grant") await saveRefreshToken(null, account);
			else renewalRetryable = true;
		} catch {
			// Offline: keep the saved token and try again later.
			renewalRetryable = true;
		}
		return null;
	})();
	const current = renewal;
	void current.finally(() => { if (renewal === current) renewal = null; });
	return current;
}

function storeToken(token: string, expiresIn: number, scope?: string): void {
	if (scope) localStorage.setItem(SCOPE_KEY, scope);
	localStorage.setItem(TOKEN_KEY, token);
	localStorage.setItem(EXPIRY_KEY, String(Date.now() + expiresIn * 1000));
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SpotifyTrack {
	id: string;
	name: string;
	artists: string;
	albumName: string;
	albumArt: string;
	durationMs: number;
	progressMs: number;
	isPlaying: boolean;
	shuffle: boolean;
	repeat: "off" | "track" | "context";
	contextUri?: string | null;
}
export interface SpotifyQueueItem {
	id: string;
	name: string;
	artists: string;
	albumArt: string;
	durationMs: number;
	uri: string;
}

export interface SpotifyPlaylist {
	id: string;
	name: string;
	imageUrl: string;
	tracksTotal: number;
	uri: string;
}
export interface SpotifyAlbum {
	id: string;
	name: string;
	imageUrl: string;
	artists: string;
	tracksTotal: number;
	uri: string;
}
export interface UseSpotifyReturn {
	error: string | null;
	track: SpotifyTrack | null;
	isConnected: boolean;
	isLoading: boolean;
	isLibraryLoading: boolean; // ← new
	/** True when this sign-in was not allowed everything the app now uses (new features): reconnect once while parked. */
	needsReconnect: boolean;
	/** Whether the song playing is in Liked Songs (null while unknown). */
	trackLiked: boolean | null;
	toggleLikeCurrent: () => Promise<void>;
	queue: SpotifyQueueItem[]; // ← new
	playlists: SpotifyPlaylist[]; // ← new
	searchResults: SpotifyQueueItem[]; // ← new
	connect: () => Promise<void>;
	play: () => Promise<void>;
	pause: () => Promise<void>;
	next: () => Promise<void>;
	previous: () => Promise<void>;
	seek: (positionMs: number) => Promise<void>;
	toggleShuffle: () => Promise<void>;
	shuffleOn: () => Promise<void>;
	cycleRepeat: () => Promise<void>;
	fetchQueue: () => Promise<void>; // ← new
	/** Shows a tapped song as playing at once; call cancelAnnounce if it then fails to start. */
	announceTrack: (item: SpotifyQueueItem) => void;
	cancelAnnounce: () => void;
	/** Jumps ahead to a song shown in the queue (`shownAt` counts from 0 over the added songs and those after them). */
	skipToQueued: (uri: string, shownAt: number) => Promise<void>;
	/** The song playing now, as the queue sees it. */
	queueNow: SpotifyQueueItem | null;
	/** Songs added from the car that are still waiting; `queue` is what follows them. */
	queueAdded: SpotifyQueueItem[];
	/** Spotify cannot remove or reorder its queue through the Web API. */
	removeFromQueue: (index: number) => Promise<void>;
	/** Move a song in "Next up" to the front. */
	moveToNext: (index: number) => Promise<void>;
	/** Put a song at the front of "Next up" (plays right after the current one). */
	playNext: (item: SpotifyQueueItem) => Promise<void>;
	fetchPlaylists: () => Promise<void>; // ← new
	/** Playlists load a screenful at a time: more when you scroll to the end. */
	fetchMorePlaylists: () => Promise<void>;
	playlistsLoading: boolean;
	hasMorePlaylists: boolean;
	search: (query: string) => Promise<void>; // ← new
	playTrack: (uri: string) => Promise<void>; // ← new
	playContext: (contextUri: string, offsetTrackUri?: string) => Promise<void>; // ← new
	/** Saved albums. */
	albums: SpotifyAlbum[];
	fetchAlbums: () => Promise<void>;
	/** The songs of a playlist or album (an album's songs carry the album's own artwork). */
	fetchCollectionTracks: (kind: "playlist" | "album" | "liked", id: string, albumArt: string, offset: number) => Promise<{ items: SpotifyQueueItem[]; nextOffset: number | null }>;
	/** Liked songs, newest first (up to 500). */
	/** Plays the liked songs from index onwards. */
	playLiked: (items: SpotifyQueueItem[], index?: number) => Promise<void>;
	/** Adds a song to the end of the play queue. */
	addToQueue: (uri: string) => Promise<void>;
	findSongs: (query: string) => Promise<SpotifyQueueItem[]>;
	playSongs: (uris: string[]) => Promise<void>;
	/** Saved podcasts and audiobooks. They need the extra permissions, so an older sign-in has to reconnect once. */
	shows: SpotifyShow[];
	audiobooks: SpotifyShow[];
	fetchShows: () => Promise<void>;
	fetchAudiobooks: () => Promise<void>;
	fetchEpisodes: (show: SpotifyShow) => Promise<SpotifyEpisode[]>;
	/** Started-but-unfinished episodes across the saved podcasts. */
	fetchContinueListening: () => Promise<SpotifyEpisode[]>;
	/** Plays episodes[index] from where it was left; audiobook chapters carry on to the next one. */
	playEpisodes: (episodes: SpotifyEpisode[], index: number) => Promise<void>;
	volume: number; // ← new
	setVolume: (pct: number) => Promise<void>; // ← new
}

/** The smallest artwork that is still sharp at `min` pixels: the large originals are slow to fetch for a thumbnail. */
function smallImage(images: { url: string; width?: number | null }[] | undefined, min: number): string {
	const list = (images ?? []).filter(image => image?.url);
	if (!list.length) return "";
	const big = list.filter(image => (image.width ?? 0) >= min).sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
	return (big[0] ?? list[0]).url;
}

/** A Spotify track object (from a playlist, album, liked songs or search) as a list row. */
function toQueueItem(item: any, fallbackArt = ""): SpotifyQueueItem {
	return {
		id: item.id ?? item.uri,
		name: item.name,
		artists: (item.artists ?? []).map((a: { name: string }) => a.name).join(", "),
		albumArt: smallImage(item.album?.images, 96) || fallbackArt,
		durationMs: item.duration_ms ?? 0,
		uri: item.uri,
	};
}

/** Turns the Web Playback SDK's state (local, instant) into the same shape the Web API polling produces. */
function trackFromSdkState(state: any): SpotifyTrack | null {
	const item = state?.track_window?.current_track;
	if (!item) return null;
	return {
		id: item.id ?? item.uri,
		name: item.name,
		artists: (item.artists ?? []).map((a: { name: string }) => a.name).join(", "),
		albumName: item.album?.name ?? "",
		albumArt: item.album?.images?.[0]?.url ?? "",
		durationMs: state.duration ?? item.duration_ms ?? 0,
		progressMs: state.position ?? 0,
		isPlaying: !state.paused,
		shuffle: !!state.shuffle,
		contextUri: state.context?.uri ?? null,
		repeat: state.repeat_mode === 2 ? "track" : state.repeat_mode === 1 ? "context" : "off",
	};
}

/** Songs added to the queue from the car, kept across restarts (Spotify keeps its queue too). */
const ADDED_KEY = "brava-queue-added";
function readAdded(): string[] {
	try { const value = JSON.parse(localStorage.getItem(ADDED_KEY) ?? "[]"); return Array.isArray(value) ? value.filter(uri => typeof uri === "string") : []; } catch { return []; }
}
function storeAdded(uris: string[]): void {
	try { localStorage.setItem(ADDED_KEY, JSON.stringify(uris)); } catch { /* They just show with the rest of the queue. */ }
}

const initialPlayerVolume = () => Math.round(100 * appScale(masterVolume.get()));

/** Setting key: resume the last music shortly after the app starts. Off unless switched on in Settings. */
export const RESUME_KEY = "brava-resume-music";
/** Setting key: play inside the app ("true", the default) or control the Spotify app on this device ("false"). */
export const INAPP_PLAYER_KEY = "brava-inapp-player";
export const INAPP_PLAYER_EVENT = "brava-inapp-player-changed";
const inAppPlayerWanted = (): boolean => { try { return localStorage.getItem(INAPP_PLAYER_KEY) !== "false"; } catch { return true; } };
let resumedThisLaunch = false;

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useSpotify(): UseSpotifyReturn {
	const [error, setError] = useState<string | null>(null);
	const [token, setToken] = useState<string | null>(() =>
		typeof window !== "undefined" ? getStoredToken() : null,
	);
	const [track, setTrack] = useState<SpotifyTrack | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

	const [queue, setQueue] = useState<SpotifyQueueItem[]>([]);
	const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([]);
	const [searchResults, setSearchResults] = useState<SpotifyQueueItem[]>([]);
	const [isLibraryLoading, setIsLibraryLoading] = useState(false);
	const [volume, setVolumeState] = useState(initialPlayerVolume);
	/** Bumped after each fresh sign-in so the in-app player restarts with the new permissions. */
	const [playerEpoch, setPlayerEpoch] = useState(0);
	const volumeSettleRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	// ── Shared token exchange (used by both Electron IPC and web fallback) ───
	const exchangeCode = useCallback((code: string, verifier: string) => {
		setIsLoading(true);
		fetch("https://accounts.spotify.com/api/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				client_id: CLIENT_ID,
				grant_type: "authorization_code",
				code,
				redirect_uri: REDIRECT_URI,
				code_verifier: verifier,
			}),
		})
			.then((r) => r.json())
			.then((data) => {
				if (data.access_token) {
					storeToken(data.access_token, data.expires_in, data.scope);
					if (data.refresh_token) void saveRefreshToken(data.refresh_token);
					setToken(data.access_token);
					setPlayerEpoch((n) => n + 1);
					setError(null);
				}
			})
			.catch((e) => console.error("Spotify token exchange failed:", e))
			.finally(() => setIsLoading(false));
	}, []);

	// ── Staying connected: with no access token, try the saved refresh token (this is what happens at
	// start-up); with one, renew it shortly before it runs out. Either way there is nothing to sign in to. ──
	useEffect(() => {
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		if (!token) {
			// No network yet at boot is normal in a car, so a failed try is repeated until it works.
			const attempt = (delay: number) => {
				void renewAccessToken().then((renewed) => {
					if (cancelled) return;
					if (renewed) setToken(renewed);
					else if (renewalRetryable) timer = setTimeout(() => attempt(Math.min(delay * 2, 60_000)), delay);
				});
			};
			attempt(5_000);
		} else {
			const expiry = parseInt(localStorage.getItem(EXPIRY_KEY) ?? "0", 10);
			timer = setTimeout(() => {
				void renewAccessToken().then((renewed) => { if (!cancelled && renewed) setToken(renewed); });
			}, Math.max(5_000, expiry - Date.now() - 120_000));
		}
		return () => { cancelled = true; if (timer) clearTimeout(timer); };
	}, [token]);

	// ── OAuth: initiate PKCE — opens system browser via Electron IPC ─────────

	const connect = useCallback(async () => {
		const verifier = generateVerifier();
		const challenge = await generateChallenge(verifier);
		localStorage.setItem(VERIFIER_KEY, verifier);

		const params = new URLSearchParams({
			client_id: CLIENT_ID,
			response_type: "code",
			redirect_uri: REDIRECT_URI,
			scope: SCOPES,
			code_challenge_method: "S256",
			code_challenge: challenge,
		});

		const authUrl = `https://accounts.spotify.com/authorize?${params}`;

		const ipc = getIpc();
		if (ipc) {
			// Electron: tell main to open the auth BrowserWindow
			ipc.send("spotify-open-auth", authUrl);
		} else {
			// Web dev fallback
			window.location.href = authUrl;
		}
	}, []);

	// ── OAuth: handle callback — IPC in Electron, URL params on web ──────────

	useEffect(() => {
		const ipc = getIpc();

		if (ipc) {
			// Electron: listen for the code from the intercepted myapp://callback
			const handler = (
				_event: unknown,
				payload: { code: string | null; error: string | null },
			) => {
				if (payload.error || !payload.code) {
					console.error("Spotify auth error:", payload.error);
					return;
				}
				const verifier = localStorage.getItem(VERIFIER_KEY);
				if (!verifier) return;
				localStorage.removeItem(VERIFIER_KEY);
				exchangeCode(payload.code, verifier);
			};

			ipc.on("spotify-auth-callback", handler);
			return () => ipc.removeListener("spotify-auth-callback", handler);
		} else {
			// Web fallback: parse ?code= from the URL after redirect
			const params = new URLSearchParams(window.location.search);
			const code = params.get("code");
			const verifier = localStorage.getItem(VERIFIER_KEY);
			if (!code || !verifier) return;
			window.history.replaceState({}, "", window.location.pathname);
			localStorage.removeItem(VERIFIER_KEY);
			exchangeCode(code, verifier);
		}
	}, [exchangeCode]);
	// ── API helper ───────────────────────────────────────────────────────────

	const spotifyFetch = useCallback(
		async (path: string, method = "GET", body?: object) => {
			try {
				if (method !== "GET") setError(null);
				if (!token) throw new Error("Connect Spotify first.");
				const send = (bearer: string) => fetch(`https://api.spotify.com/v1${path}`, {
					method,
					headers: {
						Authorization: `Bearer ${bearer}`,
						...(body ? { "Content-Type": "application/json" } : {}),
					},
					body: body ? JSON.stringify(body) : undefined,
				});
				let res = await send(token);
				if (res.status === 401) {
					// The access token ran out: renew it quietly and try once more.
					const renewed = await renewAccessToken();
					if (renewed) { setToken(renewed); res = await send(renewed); }
				}
				if (res.status === 401) {
					setToken(null);
					localStorage.removeItem(TOKEN_KEY);
					localStorage.removeItem(EXPIRY_KEY);
					throw new Error("Spotify session expired. Reconnect when parked.");
				}
				if (res.status === 204 || res.status === 202 || res.status === 200)
					return res.headers.get("content-type")?.includes("json")
						? res.json().catch((): null => null)
						: null;
				throw Object.assign(new Error(
					res.status === 404
						? "No Spotify playback device is active."
						: res.status === 429
							? "Spotify is busy. Try again shortly."
							: res.status === 403
							? "Spotify needs more permission for this. Reconnect when parked."
							: "Spotify could not complete this action.",
				), { status: res.status });
			} catch (cause) {
				setError(
					cause instanceof Error ? cause.message : "Spotify is unavailable.",
				);
				if (method === "GET") return null;
				throw cause;
			}
		},
		[token],
	);

	// The account's own name, for the list of accounts.
	useEffect(() => {
		if (!token) return;
		const account = activeAccount();
		void spotifyFetch("/me").then(me => {
			const known = accounts().find(item => item.id === account);
			if (known && me?.display_name && account === activeAccount()) saveAccount({ ...known, name: me.display_name, spotifyId: me.id });
		});
	}, [token, spotifyFetch]);

	const [queueNow, setQueueNow] = useState<SpotifyQueueItem | null>(null);
	const asQueueItem = (item: any): SpotifyQueueItem => ({
		id: item.id,
		name: item.name,
		artists: item.show?.publisher ?? (item.artists ?? []).map((a: { name: string }) => a.name).join(", "),
		albumArt: (item.album ?? item.show ?? item)?.images?.[0]?.url ?? "",
		durationMs: item.duration_ms,
		uri: item.uri,
	});
	/** The song playing and what is queued after it, straight from Spotify. */
	const readQueue = useCallback(async (): Promise<{ now: SpotifyQueueItem | null; next: SpotifyQueueItem[] } | null> => {
		const data = await spotifyFetch("/me/player/queue");
		if (!data?.queue) return null;
		return {
			now: data.currently_playing?.uri ? asQueueItem(data.currently_playing) : null,
			next: (data.queue as any[]).filter(item => item?.uri).slice(0, 30).map(asQueueItem),
		};
	}, [spotifyFetch]);
	const [queueAdded, setQueueAdded] = useState<SpotifyQueueItem[]>([]);
	const fetchQueue = useCallback(async () => {
		setIsLibraryLoading(true);
		const data = await readQueue();
		if (data) {
			const { added, rest } = splitQueue(data.next, readAdded());
			storeAdded(added.map(item => item.uri));
			setQueueAdded(added); setQueue(rest); setQueueNow(data.now);
		}
		setIsLibraryLoading(false);
	}, [readQueue]);

	// Playlists come a page at a time (the first one small, so it shows at once); the rest load as you scroll.
	const PLAYLIST_PAGE = 18;
	const [playlistsLoading, setPlaylistsLoading] = useState(false);
	const [hasMorePlaylists, setHasMorePlaylists] = useState(false);
	const playlistCount = useRef(0);
	const playlistBusy = useRef(false);
	const loadPlaylists = useCallback(async (reset: boolean) => {
		if (playlistBusy.current) return;
		playlistBusy.current = true;
		setPlaylistsLoading(true);
		try {
			const offset = reset ? 0 : playlistCount.current;
			const data = await spotifyFetch(`/me/playlists?limit=${PLAYLIST_PAGE}&offset=${offset}`);
			if (data?.items) {
				const page: SpotifyPlaylist[] = (data.items as any[]).filter(Boolean).map((pl) => ({
					id: pl.id,
					name: pl.name,
					imageUrl: smallImage(pl.images, 160),
					tracksTotal: pl.tracks?.total ?? 0,
					uri: pl.uri,
				}));
				playlistCount.current = offset + (data.items as any[]).length;
				setPlaylists(previous => (reset ? page : [...previous, ...page.filter(item => !previous.some(old => old.id === item.id))]));
				setHasMorePlaylists(!!data.next);
			}
		} finally { playlistBusy.current = false; setPlaylistsLoading(false); }
	}, [spotifyFetch]);
	const fetchPlaylists = useCallback(() => loadPlaylists(true), [loadPlaylists]);
	const fetchMorePlaylists = useCallback(() => loadPlaylists(false), [loadPlaylists]);

	// Only the newest search may show its results: while typing, an older, slower reply must not replace them.
	const searchRun = useRef(0);
	// What has already been looked up, so deleting a letter or reopening the tab shows it at once.
	const searchCache = useRef(new Map<string, SpotifyQueueItem[]>());
	const search = useCallback(
		async (query: string) => {
			const run = ++searchRun.current;
			const key = query.trim().toLowerCase();
			const known = key ? searchCache.current.get(key) : [];
			if (known) {
				setSearchResults(known);
				setIsLibraryLoading(false);
				return;
			}
			setIsLibraryLoading(true);
			const data = await spotifyFetch(`/search?q=${encodeURIComponent(key)}&type=track&limit=20`);
			const found = data?.tracks?.items ? (data.tracks.items as any[]).filter(Boolean).map((item) => toQueueItem(item)) : null;
			if (found) {
				if (searchCache.current.size >= 50) searchCache.current.delete(searchCache.current.keys().next().value);
				searchCache.current.set(key, found);
			}
			if (run !== searchRun.current) return;
			if (found) setSearchResults(found);
			setIsLibraryLoading(false);
		},
		[spotifyFetch],
	);

	/** A search whose results go to the caller, leaving the library's own results alone. */
	const findSongs = useCallback(async (query: string): Promise<SpotifyQueueItem[]> => {
		const data = await spotifyFetch(`/search?q=${encodeURIComponent(query)}&type=track&limit=10`);
		if (!data?.tracks?.items) throw new Error("Could not search just now.");
		return (data.tracks.items as any[]).filter(Boolean).map((item) => toQueueItem(item));
	}, [spotifyFetch]);

	// ── Liked songs and the queue ────────────────────────────────────────────
	const [albums, setAlbums] = useState<SpotifyAlbum[]>([]);
	const fetchAlbums = useCallback(async () => {
		setIsLibraryLoading(true);
		try {
			const data = await spotifyFetch("/me/albums?limit=50");
			if (data?.items) setAlbums((data.items as any[]).map(entry => entry.album).filter(Boolean).map(album => ({
				id: album.id,
				name: album.name,
				imageUrl: album.images?.[0]?.url ?? "",
				artists: (album.artists ?? []).map((a: { name: string }) => a.name).join(", "),
				tracksTotal: album.total_tracks ?? 0,
				uri: album.uri,
			})));
		} finally { setIsLibraryLoading(false); }
	}, [spotifyFetch]);
	const fetchCollectionTracks = useCallback(async (kind: "playlist" | "album" | "liked", id: string, albumArt: string, offset: number): Promise<{ items: SpotifyQueueItem[]; nextOffset: number | null }> => {
		const base = kind === "liked" ? "/me/tracks" : kind === "playlist" ? `/playlists/${id}/tracks` : `/albums/${id}/tracks`;
		const page = await spotifyFetch(`${base}?limit=10&offset=${offset}`);
		if (!page?.items) throw new Error("Could not load songs. Try again.");
		const items = (page.items as any[]).map(entry => kind === "album" ? entry : entry?.track)
			.filter(item => item?.uri && item.type !== "episode" && (kind !== "liked" || (item.type === "track" && !item.is_local))).map(item => toQueueItem(item, albumArt));
		return { items, nextOffset: page.next ? offset + page.items.length : null };
	}, [spotifyFetch]);

	// ── Podcasts and audiobooks ──────────────────────────────────────────────
	const [shows, setShows] = useState<SpotifyShow[]>([]);
	const [audiobooks, setAudiobooks] = useState<SpotifyShow[]>([]);
	const fetchShows = useCallback(async () => {
		setIsLibraryLoading(true);
		try { setShows(parseShows(await spotifyFetch("/me/shows?limit=50"))); } finally { setIsLibraryLoading(false); }
	}, [spotifyFetch]);
	const fetchAudiobooks = useCallback(async () => {
		setIsLibraryLoading(true);
		try { setAudiobooks(parseAudiobooks(await spotifyFetch("/me/audiobooks?limit=50"))); } finally { setIsLibraryLoading(false); }
	}, [spotifyFetch]);
	const fetchEpisodes = useCallback(async (show: SpotifyShow): Promise<SpotifyEpisode[]> => {
		const path = show.kind === "audiobook" ? `/audiobooks/${show.id}/chapters?limit=50` : `/shows/${show.id}/episodes?limit=50`;
		return parseEpisodes(await spotifyFetch(path), show.name);
	}, [spotifyFetch]);
	const fetchContinueListening = useCallback(async (): Promise<SpotifyEpisode[]> => {
		// Spotify has no "continue listening" call, so look at the newest episodes of the first few saved podcasts.
		const list = shows.length ? shows : parseShows(await spotifyFetch("/me/shows?limit=50"));
		const batches = await Promise.all(list.slice(0, 8).map(show => fetchEpisodes(show)));
		return batches.flatMap(batch => inProgress(batch)).slice(0, 10);
	}, [shows, spotifyFetch, fetchEpisodes]);

	// ── Polling: fetch current playback every 3 s ────────────────────────────

	// The song just tapped is shown at once, before Spotify has started it. Reports of the old song are ignored until the new one arrives
	// (or a few seconds pass), so the display does not flick back.
	const announcedRef = useRef<{ id: string; until: number } | null>(null);
	const showTrack = useCallback((next: SpotifyTrack | null) => {
		const held = announcedRef.current;
		if (held) {
			if (next?.id === held.id || Date.now() > held.until) announcedRef.current = null;
			else return;
		}
		setTrack(next);
	}, []);
	const announceTrack = useCallback((item: SpotifyQueueItem) => {
		announcedRef.current = { id: item.id, until: Date.now() + 8000 };
		setTrack(previous => ({ id: item.id, name: item.name, artists: item.artists, albumName: "", albumArt: item.albumArt, durationMs: item.durationMs, progressMs: 0, isPlaying: true, shuffle: previous?.shuffle ?? false, repeat: previous?.repeat ?? "off", contextUri: previous?.contextUri ?? null }));
	}, []);
	/** The song did not start after all: go back to what Spotify says is playing. */
	const cancelAnnounce = useCallback(() => { announcedRef.current = null; }, []);

	const fetchPlayback = useCallback(async () => {
		// When this app is the active player, read it locally: no network round trip, so no lag or stale values.
		const local = playerRef.current ? await playerRef.current.getCurrentState().catch((): null => null) : null;
		if (local) {
			activeDeviceRef.current = ownDeviceRef.current;
			showTrack(trackFromSdkState(local));
			if (!volumeSettleRef.current) void playerRef.current!.getVolume().then((v) => { if (!volumeSettleRef.current && typeof v === "number") setVolumeState(Math.round(v * 100)); }).catch((): void => undefined);
			return;
		}
		const data = await spotifyFetch("/me/player?additional_types=episode");
		activeDeviceRef.current = data?.device?.id ?? null;
		// Nothing is loaded in the in-app player (checked above), so "playing on it" is left from before the car was switched off.
		const leftover = isLeftover(data?.device?.id, ownDeviceRef.current, pastPlayerIds());
		leftoverRef.current = leftover;
		if (!data?.item) {
			showTrack(null);
			return;
		}
		showTrack({
			id: data.item.id,
			name: data.item.name,
			artists: data.item.show ? data.item.show.publisher ?? "" : (data.item.artists ?? [])
				.map((a: { name: string }) => a.name)
				.join(", "),
			albumName: (data.item.album ?? data.item.show)?.name ?? "",
			albumArt: (data.item.album ?? data.item.show ?? data.item)?.images?.[0]?.url ?? "",
			durationMs: data.item.duration_ms,
			progressMs: data.progress_ms ?? 0,
			isPlaying: data.is_playing && !leftover,
			shuffle: data.shuffle_state,
			repeat: data.repeat_state as SpotifyTrack["repeat"],
			contextUri: data.context?.uri ?? null,
		});
		if (!volumeSettleRef.current) {
			setVolumeState(data.device?.volume_percent ?? 50);
		}
	}, [spotifyFetch]);

	useEffect(() => {
		if (!token) {
			setTrack(null);
			return;
		}
		const poll = () => fetchPlayback().catch(() => setTrack(null));
		poll();
		pollRef.current = setInterval(poll, 1000);
		return () => {
			if (pollRef.current) clearInterval(pollRef.current);
		};
	}, [token, fetchPlayback]);

	// ── The app as its own Spotify player (Web Playback SDK) ──────────────────
	// Registers a "Brava" device inside this window, so no spotifyd / desktop app is needed.
	// Needs Widevine (castlabs Electron) and Premium. Other devices are still used if it can't start.
	const ownDeviceRef = useRef<string | null>(null);
	/** The Spotify device that is playing right now, as last seen. */
	const activeDeviceRef = useRef<string | null>(null);
	const playerRef = useRef<SpotifyPlayer | null>(null);
	/** True when what Spotify last reported belongs to a player of ours that is not actually playing it. */
	const leftoverRef = useRef(false);
	const [ownReady, setOwnReady] = useState(false);
	const tokenRef = useRef<string | null>(token);
	tokenRef.current = token;
	const hasToken = !!token;
	const [inApp, setInApp] = useState(inAppPlayerWanted);
	useEffect(() => {
		const update = () => setInApp(inAppPlayerWanted());
		window.addEventListener(INAPP_PLAYER_EVENT, update);
		return () => window.removeEventListener(INAPP_PLAYER_EVENT, update);
	}, []);
	useEffect(() => {
		if (!hasToken || !inApp) return;
		let player: SpotifyPlayer | null = null;
		let cancelled = false;
		let retryTimer: ReturnType<typeof setTimeout> | undefined;
		const start = () => {
			if (cancelled || !window.Spotify) return;
			player = new window.Spotify.Player({
				// The same plain name as the car's own player (spotifyd): Spotify shows "Brava" whichever one is playing. The app tells the two
				// apart by device id, preferring the car's own player when it is online.
				name: process.env.SPOTIFY_DEVICE_NAME || "Brava",
				getOAuthToken: (cb) => {
					const current = tokenRef.current ?? getStoredToken();
					if (current) cb(current);
					else void renewAccessToken().then((t) => { if (t) cb(t); });
				},
				volume: initialPlayerVolume() / 100,
			});
			player.addListener("player_state_changed", state => {
				if (!cancelled && state) showTrack(trackFromSdkState(state));
			});
			player.addListener("ready", ({ device_id }) => { ownDeviceRef.current = device_id; rememberPlayerId(device_id); setOwnReady(true); });
			player.addListener("not_ready", () => { ownDeviceRef.current = null; setOwnReady(false); });
			// Spotify skips to the next song on every playback error. If they keep coming (for example the audio licence is
			// refused), stop instead of racing through the whole playlist.
			const errorTimes: number[] = [];
			for (const kind of ["initialization_error", "authentication_error", "account_error", "playback_error"] as const) {
				player.addListener(kind, ({ message }) => {
					console.error(`Spotify player ${kind}:`, message);
					if (kind === "playback_error") {
						const now = Date.now();
						errorTimes.push(now);
						while (errorTimes.length && now - errorTimes[0] > 8000) errorTimes.shift();
						if (errorTimes.length >= 3) { errorTimes.length = 0; void player?.pause(); setError("Spotify could not play these songs in the app (audio licence refused). Playback stopped."); }
					}
					if (kind === "authentication_error") setError("Spotify needs new permissions. Tap Reconnect.");
					if (kind === "account_error") setError("Spotify Premium is needed to play in the app.");
					if (kind === "initialization_error") setError("This build cannot play Spotify audio (Widevine missing).");
				});
			}
			playerRef.current = player;
			// Connecting fails quietly when the network is not up yet at start-up (normal in a car): try again until it works.
			const connectWithRetry = (delay: number) => {
				void player?.connect().then(ok => {
					if (!ok && !cancelled) retryTimer = setTimeout(() => connectWithRetry(Math.min(delay * 2, 30_000)), delay);
				}).catch((): void => undefined);
			};
			connectWithRetry(2000);
		};
		// The SDK script also comes from the internet: with no network at start-up it failed once and was never fetched again,
		// so the in-app player never started ("The car player is starting" for ever).
		const loadScript = (delay: number) => {
			if (cancelled || window.Spotify) return;
			document.getElementById("spotify-sdk")?.remove();
			const script = document.createElement("script");
			script.id = "spotify-sdk";
			script.src = "https://sdk.scdn.co/spotify-player.js";
			script.async = true;
			script.onerror = () => { script.remove(); if (!cancelled) retryTimer = setTimeout(() => loadScript(Math.min(delay * 2, 30_000)), delay); };
			document.body.appendChild(script);
		};
		if (window.Spotify) start();
		else {
			window.onSpotifyWebPlaybackSDKReady = start;
			loadScript(2000);
		}
		return () => { cancelled = true; clearTimeout(retryTimer); ownDeviceRef.current = null; playerRef.current = null; player?.disconnect(); };
	}, [hasToken, playerEpoch, inApp]);

	// ── The car's own player ─────────────────────────────────────────────────
	// Nothing is "active" on a fresh start, and Spotify then refuses every command. So when nothing is
	// playing, start on the car's player by name instead of asking the user to open Spotify somewhere.
	const listDevices = useCallback(async () => {
		const data = await spotifyFetch("/me/player/devices");
		return ((data?.devices ?? []) as { name: string; id: string | null; type: string; is_active: boolean; is_restricted: boolean }[]).filter(item => item.id && !item.is_restricted);
	}, [spotifyFetch]);
	const findCarDevice = useCallback(async (): Promise<string | null> => {
		const devices = await listDevices();
		const own = ownDeviceRef.current;
		// A player of ours from an earlier run can stay listed for a while, but nothing is behind it.
		const gone = pastPlayerIds().filter(id => id !== own);
		// The car's own player if it is there, then this app's player. Otherwise, so it also works on a development PC,
		// whatever is already active, then any computer running Spotify (the desktop app counts), then any device.
		const device = devices.find(item => item.id !== own && !gone.includes(item.id!) && item.name.toLowerCase() === CAR_DEVICE_NAME)
			?? devices.find(item => item.id === own)
			?? devices.find(item => item.is_active && !gone.includes(item.id!))
			?? devices.find(item => item.type === "Computer" && !gone.includes(item.id!))
			?? devices.find(item => !gone.includes(item.id!));
		return device?.id ?? own ?? null;
	}, [listDevices]);
	/** Send selections to the selected car player, even if another Spotify device is active. */
	const onCarDevice = useCallback(async (path: string): Promise<string> => {
		const id = inApp ? ownDeviceRef.current : await findCarDevice();
		if (inApp && !id) throw new Error("The car player is starting. Try again shortly.");
		return id ? `${path}${path.includes("?") ? "&" : "?"}device_id=${encodeURIComponent(id)}` : path;
	}, [inApp, findCarDevice]);

	// ── Optional: carry on with the last music a few seconds after start-up (Settings > Music on start) ──
	// Once per launch, and never takes over a phone or other device that is already playing.
	useEffect(() => {
		// With the in-app player, wait until it has registered; with the car's own player (spotifyd) there is nothing to wait for.
		if (resumedThisLaunch || (inApp ? !ownReady : !hasToken)) return;
		let wanted = false;
		try { wanted = localStorage.getItem(RESUME_KEY) === "true"; } catch { /* Off. */ }
		if (!wanted) return;
		const timer = setTimeout(() => {
			resumedThisLaunch = true;
			void (async () => {
				const current = await spotifyFetch("/me/player");
				if (current?.is_playing && !isLeftover(current.device?.id, ownDeviceRef.current, pastPlayerIds())) return;
				const id = await findCarDevice();
				if (id) await spotifyFetch("/me/player", "PUT", { device_ids: [id], play: true }).catch((): void => undefined);
			})();
		}, 3000);
		return () => clearTimeout(timer);
	}, [ownReady, hasToken, inApp, spotifyFetch, findCarDevice]);

	/** True when this app is the active Spotify player, so controls can run locally and instantly. */
	const localPlayer = useCallback(async (): Promise<boolean> => !!playerRef.current && !!(await playerRef.current.getCurrentState().catch((): null => null)), []);

	// ── Playback controls ────────────────────────────────────────────────────

	const play = useCallback(async () => {
		if (!track || leftoverRef.current) {
			// Nothing active: wake the car's player and carry on with what it last played.
			if (inApp && !ownDeviceRef.current) throw new Error("The car player is starting. Try again shortly.");
			const id = await findCarDevice();
			if (id) {
				await spotifyFetch("/me/player", "PUT", { device_ids: [id], play: true });
				leftoverRef.current = false;
				setTimeout(() => { void fetchPlayback().catch(() => setTrack(null)); }, 800);
				return;
			}
		}
		if (await localPlayer()) { await playerRef.current!.resume(); setTrack((t) => t && { ...t, isPlaying: true }); return; }
		await spotifyFetch("/me/player/play", "PUT");
		setTrack((t) => t && { ...t, isPlaying: true });
	}, [spotifyFetch, track, findCarDevice, fetchPlayback, inApp]);

	const pause = useCallback(async () => {
		setTrack((t) => t && { ...t, isPlaying: false });
		if (await localPlayer()) { await playerRef.current!.pause(); return; }
		await spotifyFetch("/me/player/pause", "PUT");
	}, [spotifyFetch]);

	const next = useCallback(async () => {
		if (await localPlayer()) { await playerRef.current!.nextTrack(); setTimeout(() => { void fetchPlayback().catch(() => setTrack(null)); }, 250); return; }
		await spotifyFetch("/me/player/next", "POST");
		setTimeout(() => {
			void fetchPlayback().catch(() => setTrack(null));
		}, 600);
	}, [spotifyFetch, fetchPlayback]);

	const previous = useCallback(async () => {
		// As in Spotify itself: part-way into a song this starts it again; right at the start it goes back one.
		const state = playerRef.current ? await playerRef.current.getCurrentState().catch((): null => null) : null;
		const restart = restartsSong(state ? state.position : track?.progressMs);
		const from: string | undefined = state ? state.track_window?.current_track?.id : track?.id;
		if (restart) {
			if (state) await playerRef.current!.seek(0);
			else await spotifyFetch("/me/player/seek?position_ms=0", "PUT");
			setTrack((t) => t && { ...t, progressMs: 0 });
		} else if (state) {
			// The player's own previousTrack can land on the song with no sound while reporting it as playing. Starting the
			// song above it from the playlist is the same as picking a song, which does play, so that is used when possible.
			const before = state.track_window?.previous_tracks?.slice(-1)[0];
			const context: string | undefined = state.context?.uri;
			const device = ownDeviceRef.current;
			let started = false;
			if (before?.uri && context && device) {
				try {
					await spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(device)}`, "PUT", { context_uri: context, offset: { uri: before.uri }, position_ms: 0 });
					started = true;
				} catch { /* Falls back to the player's own previous. */ }
			}
			if (!started) await playerRef.current!.previousTrack();
		} else await spotifyFetch("/me/player/previous", "POST");
		// Previous always ends with the song playing.
		await playAfterSkip({
			from: restart ? undefined : from,
			read: state
				? async () => {
					const now = await playerRef.current?.getCurrentState().catch((): null => null);
					return now && !now.loading ? { id: now.track_window?.current_track?.id, paused: now.paused } : null;
				}
				: async () => { const data = await spotifyFetch("/me/player"); return data?.item ? { id: data.item.id, paused: !data.is_playing } : null; },
			pause: state ? async () => { await playerRef.current?.pause(); } : () => spotifyFetch("/me/player/pause", "PUT"),
			resume: state ? async () => { await playerRef.current?.resume(); } : () => spotifyFetch("/me/player/play", "PUT"),
			wait: () => new Promise<void>(resolve => setTimeout(resolve, state ? 250 : 600)),
		});
		void fetchPlayback().catch(() => setTrack(null));
	}, [spotifyFetch, fetchPlayback, track?.progressMs, track?.id]);

	const seek = useCallback(async (positionMs: number) => {
		const max = track?.durationMs ?? positionMs;
		const clamped = Math.max(0, Math.min(max > 0 ? max : positionMs, Math.round(positionMs)));
		setTrack((t) => t && { ...t, progressMs: clamped });
		if (await localPlayer()) {
			await playerRef.current!.seek(clamped);
			return;
		}
		await spotifyFetch(`/me/player/seek?position_ms=${clamped}`, "PUT");
	}, [spotifyFetch, track?.durationMs, localPlayer]);

	const toggleShuffle = useCallback(async () => {
		const next = !track?.shuffle;
		await spotifyFetch(`/me/player/shuffle?state=${next}`, "PUT");
		setTrack((t) => t && { ...t, shuffle: next });
	}, [spotifyFetch, track?.shuffle]);

	const cycleRepeat = useCallback(async () => {
		const next =
			track?.repeat === "off"
				? "context"
				: track?.repeat === "context"
					? "track"
					: "off";
		await spotifyFetch(`/me/player/repeat?state=${next}`, "PUT");
		setTrack((t) => t && { ...t, repeat: next });
	}, [spotifyFetch, track?.repeat]);

	const setVolume = useCallback(
		async (pct: number) => {
			setVolumeState(pct);
			if (inApp) {
				if (playerRef.current) await playerRef.current.setVolume(pct / 100);
			} else {
				await spotifyFetch(await onCarDevice(`/me/player/volume?volume_percent=${pct}`), "PUT");
			}
			// Block fetchPlayback from overwriting this for 2s
			if (volumeSettleRef.current) clearTimeout(volumeSettleRef.current);
			volumeSettleRef.current = setTimeout(() => {
				volumeSettleRef.current = null;
			}, 2000);
		},
		[inApp, onCarDevice, spotifyFetch],
	);

	/** Shuffle on for what has just been started. The player can take a moment to count as active, so a first refusal is retried. */
	const shuffleOn = useCallback(async () => {
		const send = async () => { await spotifyFetch(await onCarDevice("/me/player/shuffle?state=true"), "PUT"); };
		try { await send(); }
		catch { await new Promise(resolve => setTimeout(resolve, 1200)); await send(); }
		setTrack((t) => t && { ...t, shuffle: true });
	}, [spotifyFetch, onCarDevice]);

	const playTrack = useCallback(
		async (uri: string) => {
			await spotifyFetch(await onCarDevice("/me/player/play"), "PUT", { uris: [uri] });
			setTimeout(() => {
				void fetchPlayback().catch(() => setTrack(null));
			}, 600);
		},
		[spotifyFetch, fetchPlayback, onCarDevice],
	);

	const selectingRef = useRef(false);
	const startSelection = useCallback(async (body: Record<string, unknown>, selected?: string) => {
		if (selectingRef.current) throw new Error("A song selection is already in progress.");
		selectingRef.current = true;
		try {
			const playPath = await onCarDevice("/me/player/play");
			const query = playPath.includes("?") ? playPath.slice(playPath.indexOf("?")) : "";
			const deviceId = new URLSearchParams(query).get("device_id");
			const waitFor = async (matches: (state: any) => boolean, attempts: number, interval: number) => {
				for (let attempt = 0; attempt < attempts; attempt++) {
					const local = deviceId && deviceId === ownDeviceRef.current
						? await playerRef.current?.getCurrentState().catch((): null => null) : null;
					const state = local ? { device: { id: deviceId }, shuffle_state: local.shuffle, item: local.track_window?.current_track, context: local.context } : await spotifyFetch("/me/player");
					if (state && (!deviceId || state.device?.id === deviceId) && matches(state)) return true;
					if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, interval));
				}
				return false;
			};
			const confirm = async (matches: (state: any) => boolean) => {
				if (!await waitFor(matches, 20, 250)) throw new Error("Spotify did not confirm the selected song. Try again.");
			};
			const start = async () => { await spotifyFetch(playPath, "PUT", body); };
			const matchesSelection = (state: any) => state.item?.uri === selected && (!body.context_uri || state.context?.uri === body.context_uri ||
				(body.context_uri === "spotify:collection:tracks" && state.context?.uri?.endsWith(":collection")));
			// The embedded player normally honours native context offsets with shuffle already on.
			// Confirm locally before using the slower shuffle-off sequence for players that ignore them.
			if (selected && track?.shuffle && body.offset && deviceId && deviceId === ownDeviceRef.current) {
				await start();
				if (await waitFor(matchesSelection, 5, 150)) return;
			}
			await playSelectedWithShuffle({
				shuffle: !!selected && !!track?.shuffle,
				setShuffle: async enabled => { await spotifyFetch(`/me/player/shuffle?state=${enabled}${deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : ""}`, "PUT"); },
				start,
				waitForShuffleOff: () => confirm(state => state.shuffle_state === false),
				waitForSelection: () => confirm(matchesSelection),
			});
			setTimeout(() => { void fetchPlayback().catch(() => setTrack(null)); }, 600);
		} finally { selectingRef.current = false; }
	}, [onCarDevice, spotifyFetch, track?.shuffle, fetchPlayback]);

	const playContext = useCallback(
		async (contextUri: string, offsetTrackUri?: string) => {
			const body: Record<string, unknown> = { context_uri: contextUri };
			if (offsetTrackUri) body.offset = { uri: offsetTrackUri };
			await startSelection(body, offsetTrackUri);
		},
		[startSelection],
	);

	const playLiked = useCallback(async (liked: SpotifyQueueItem[], index = 0) => {
		const selected = liked[index]?.uri;
		if (!selected) return;
		await playLikedSelection(selected, startSelection, () => loadLikedUris(offset => spotifyFetch(`/me/tracks?limit=50&offset=${offset}`)));
	}, [spotifyFetch, startSelection]);

	// Jumping ahead is starting the playlist or album at the song (one request) when that keeps the order; otherwise it is pressing
	// "next", one confirmed press at a time. A run of unconfirmed presses gets merged or doubled by Spotify and lands on the wrong song.
	const skippingRef = useRef(false);
	const skipToQueued = useCallback(async (uri: string, shownAt: number) => {
		if (skippingRef.current) return;
		skippingRef.current = true;
		try {
			// Both reads at once: every round trip here is time before the music changes.
			const [current, playing] = await Promise.all([readQueue(), spotifyFetch("/me/player").catch((): null => null)]);
			const count = current ? skipsTo(current.next, uri, shownAt) : 0;
			if (!current || !count) throw new Error("That song is no longer in the queue.");
			const addedCount = splitQueue(current.next, readAdded()).added.length;
			const contextUri: string | null | undefined = playing?.context?.uri ?? track?.contextUri;
			const method = jumpMethod(count, addedCount, contextUri, playing?.shuffle_state ?? track?.shuffle ?? true);
			if (method !== "skip") {
				try {
					if (method === "liked") await playLikedSelection(uri, startSelection, () => loadLikedUris(offset => spotifyFetch(`/me/tracks?limit=50&offset=${offset}`)));
					else await startSelection({ context_uri: contextUri, offset: { uri } }, uri);
					return;
				} catch {
					// The song may have come from Spotify's autoplay after the playlist ended: fall back to pressing "next".
					setError(null);
				}
			}
			// When the in-app player is the one playing, press and watch it directly: no wait for Spotify's servers to catch up.
			const local = await localPlayer();
			const sdkUris = (state: any): string[] | null => {
				const item = state?.track_window?.current_track;
				const uris: string[] | null = item ? [item.uri, item.linked_from?.uri].filter(Boolean) : null;
				// The in-app player ignores "next" while the song it moved to is still loading: count a press as done once it has
				// loaded, unless that is the tapped song.
				return state?.loading && !uris?.includes(uri) ? null : uris;
			};
			await stepToQueued({
				uri,
				count,
				order: [current.now?.uri ?? playing?.item?.uri ?? "", ...current.next.map(item => item.uri)],
				playing: local
					? async () => sdkUris(await playerRef.current?.getCurrentState().catch((): null => null))
					: async () => { const data = await spotifyFetch("/me/player"); return data?.item?.uri ? [data.item.uri, data.item.linked_from?.uri].filter(Boolean) : null; },
				press: local ? async () => { await playerRef.current!.nextTrack(); } : () => spotifyFetch("/me/player/next", "POST"),
				wait: ms => new Promise<void>(resolve => setTimeout(resolve, ms)),
				pollMs: local ? 100 : 250,
			});
		} finally {
			skippingRef.current = false;
			// The tapped song already shows as playing; the queue list catches up in the background.
			void fetchQueue();
		}
	}, [readQueue, spotifyFetch, fetchQueue, startSelection, localPlayer, track?.contextUri, track?.shuffle]);

	const addToQueue = useCallback(async (uri: string) => {
		await spotifyFetch(await onCarDevice(`/me/player/queue?uri=${encodeURIComponent(uri)}`), "POST");
		storeAdded([...readAdded(), uri].slice(-50));
	}, [spotifyFetch, onCarDevice]);

	const queueEditingUnavailable = useCallback(async () => {
		const message = "Spotify does not support editing the queue here. Use Spotify to remove or reorder songs.";
		setError(message);
		throw new Error(message);
	}, []);
	const removeFromQueue = queueEditingUnavailable;
	const moveToNext = queueEditingUnavailable;
	const playNext = queueEditingUnavailable;

	// ── Is the playing song liked, and a heart to change it ──────────────────
	const [trackLiked, setTrackLiked] = useState<boolean | null>(null);
	const grantedScope = (() => { try { return localStorage.getItem(SCOPE_KEY); } catch { return null; } })();
	const needsReconnect = !!token && !!grantedScope && SCOPES.split(" ").some(scope => !grantedScope.split(" ").includes(scope));
	const likedId = track?.id ?? null;
	useEffect(() => {
		setTrackLiked(null);
		if (!likedId || !token || needsReconnect) return;
		let cancelled = false;
		void spotifyFetch(`/me/tracks/contains?ids=${encodeURIComponent(likedId)}`).then(result => { if (!cancelled && Array.isArray(result)) setTrackLiked(!!result[0]); });
		return () => { cancelled = true; };
	}, [likedId, token, needsReconnect, spotifyFetch]);
	const toggleLikeCurrent = useCallback(async () => {
		if (!likedId || trackLiked === null) return;
		const next = !trackLiked;
		setTrackLiked(next);
		try { await spotifyFetch(`/me/tracks?ids=${encodeURIComponent(likedId)}`, next ? "PUT" : "DELETE"); }
		catch (cause) { setTrackLiked(!next); throw cause; }
	}, [likedId, trackLiked, spotifyFetch]);

	/** Plays these songs, in this order. */
	const playSongs = useCallback(async (uris: string[]) => {
		if (!uris.length) return;
		await spotifyFetch(await onCarDevice("/me/player/play"), "PUT", { uris: uris.slice(0, 100) });
		setTimeout(() => { void fetchPlayback().catch(() => setTrack(null)); }, 600);
	}, [spotifyFetch, fetchPlayback, onCarDevice]);

	const playEpisodes = useCallback(
		async (episodes: SpotifyEpisode[], index: number) => {
			if (!episodes[index]) return;
			await spotifyFetch(await onCarDevice("/me/player/play"), "PUT", playBody(episodes, index));
			setTimeout(() => {
				void fetchPlayback().catch(() => setTrack(null));
			}, 600);
		},
		[spotifyFetch, fetchPlayback, onCarDevice],
	);

	return {
		error,
		shows,
		audiobooks,
		fetchShows,
		fetchAudiobooks,
		fetchEpisodes,
		fetchContinueListening,
		playEpisodes,
		track,
		isConnected: !!token,
		isLoading,
		isLibraryLoading,
		needsReconnect,
		trackLiked,
		toggleLikeCurrent,
		queue,
		playlists,
		searchResults,
		connect,
		play,
		pause,
		next,
		previous,
		seek,
		toggleShuffle,
		shuffleOn,
		cycleRepeat,
		fetchQueue,
		announceTrack,
		cancelAnnounce,
		skipToQueued,
		queueNow,
		queueAdded,
		removeFromQueue,
		moveToNext,
		playNext,
		fetchPlaylists,
		fetchMorePlaylists,
		playlistsLoading,
		hasMorePlaylists,
		search,
		playTrack,
		playContext,
		albums,
		fetchAlbums,
		fetchCollectionTracks,
		playLiked,
		addToQueue,
		findSongs,
		playSongs,
		volume,
		setVolume,
	};
}
// ─── Electron IPC helper ──────────────────────────────────────────────────────
// nodeIntegration: true means we can require electron directly in the renderer
function getIpc() {
	try {
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		return (window as any).require("electron").ipcRenderer ?? null;
	} catch {
		return null;
	}
}
