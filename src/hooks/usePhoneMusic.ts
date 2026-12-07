import { ipcRenderer } from "electron";
import { useRef } from "react";
import { remoteBridge } from "./useRemoteDestination";
import { useEvery } from "./usePhoneSync";
import type { UseSpotifyReturn } from "./useSpotify";
import type { LocalMusic } from "./useLocalMusic";
import { fetchAllTracks, type DownloadSource } from "../lib/offlineLibrary";
import { ANY_NETWORK, MUSIC_NETWORK_KEY } from "../lib/phoneSync";

/** Whether the car is on the network chosen for these downloads. */
export async function onNetwork(chosen: string): Promise<boolean> {
	if (chosen === ANY_NETWORK) return true;
	const state = (await ipcRenderer.invoke("wifi:state")) as { networks: { ssid: string; connected: boolean }[] };
	return state.networks.some((network) => network.connected && network.ssid === chosen);
}

const key = (source: { kind: string; id: string }) => `${source.kind}:${source.id}`;

/** Tells the phone what can be downloaded, and downloads what it picks, one at a time, on the chosen Wi-Fi. */
export function usePhoneMusic(spotify: UseSpotifyReturn, local: LocalMusic) {
	const sent = useRef("");
	const fetched = useRef(false);
	/** The pick being downloaded, removed from the phone's list once it has finished. */
	const started = useRef<string | null>(null);
	const failures = useRef<Record<string, number>>({});

	useEvery(30000, async () => {
		const bridge = remoteBridge();
		const chosen = localStorage.getItem(MUSIC_NETWORK_KEY) ?? "";
		const code = bridge && (await bridge.getState()).code;
		if (!bridge || !code || !chosen || !spotify.isConnected) return;
		if (!fetched.current) {
			fetched.current = true;
			await Promise.all([spotify.fetchPlaylists(), spotify.fetchAlbums()]);
		}
		const done = local.playlists.flatMap((list) => list.downloadId && list.source ? [list.source] : []);
		const items = [
			{ kind: "liked", id: "", name: "Liked songs" },
			...spotify.playlists.map((item) => ({ kind: "playlist", id: item.id, name: item.name })),
			...spotify.albums.map((item) => ({ kind: "album", id: item.id, name: item.name })),
		].slice(0, 200);
		const body = JSON.stringify({ items, done });
		if (sent.current !== code + body && (await bridge.request("PUT", "music-library", body)).ok) sent.current = code + body;

		if (local.download?.state === "running") {
			// A download picked up again after the car was switched off: it is still this pick, so it comes off the list when done.
			if (local.download.source && !started.current) started.current = key(local.download.source);
			return;
		}
		if (!(await onNetwork(chosen))) return;
		const reply = await bridge.request("GET", "music-requests");
		if (!reply.ok) return;
		const wanted = ((reply.data as { value: { items: DownloadSource[] } | null }).value?.items ?? []);
		if (started.current) {
			// Finished, failed or cancelled: it comes off the list either way, so nothing is retried forever.
			await bridge.request("DELETE", `music-requests?id=${encodeURIComponent(started.current)}`);
			started.current = null;
			return;
		}
		const next = wanted[0];
		if (!next) return;
		try {
			const tracks = await fetchAllTracks(spotify.fetchCollectionTracks, next);
			await local.downloadPlaylist(next.name, tracks, next);
			started.current = key(next);
		} catch (error) {
			console.warn("[phone] could not download", next.name, error);
			// One that keeps failing is dropped, so it does not hold up the ones behind it.
			failures.current[key(next)] = (failures.current[key(next)] ?? 0) + 1;
			if (failures.current[key(next)] >= 3) await bridge.request("DELETE", `music-requests?id=${encodeURIComponent(key(next))}`);
		}
	});
}
