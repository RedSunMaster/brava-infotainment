import type { SpotifyQueueItem } from "../hooks/useSpotify";
import type { LocalPlaylist, LocalTrack } from "../hooks/useLocalMusic";

export interface DownloadSource { kind: "playlist" | "album" | "liked"; id: string; name: string }
type FetchPage = (kind: DownloadSource["kind"], id: string, albumArt: string, offset: number) => Promise<{ items: SpotifyQueueItem[]; nextOffset: number | null }>;

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Waits between tries of one page. A big playlist takes hundreds of page requests, and Spotify answers some of them with "busy". */
export const PAGE_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000, 30_000];

export async function fetchAllTracks(fetchPage: FetchPage, source: DownloadSource, albumArt = "", delays = PAGE_RETRY_DELAYS_MS): Promise<SpotifyQueueItem[]> {
	const all: SpotifyQueueItem[] = [];
	let offset: number | null = 0;
	do {
		const at: number = offset;
		let page: Awaited<ReturnType<FetchPage>> | undefined;
		for (let attempt = 0; !page; attempt++) {
			try { page = await fetchPage(source.kind, source.kind === "liked" ? "" : source.id, albumArt, at); }
			catch (error) { if (attempt >= delays.length) throw error; await wait(delays[attempt]); }
		}
		all.push(...page.items.filter(item => item.uri.startsWith("spotify:track:")));
		offset = page.nextOffset;
	} while (offset !== null);
	if (!all.length) throw new Error("No downloadable songs were found.");
	return all;
}

/** There is one Liked Songs, whatever id it was saved under: older downloads started from the phone have none. */
export const sameSource = (a?: DownloadSource, b?: DownloadSource) => !!a && !!b && a.kind === b.kind && (a.kind === "liked" || a.id === b.id);

/** Whether a Spotify playback context (such as spotify:playlist:ID) refers to this download. */
export function matchesContext(source: DownloadSource | undefined, contextUri: string | null | undefined): boolean {
	if (!source || !contextUri) return false;
	if (source.kind === "liked") return contextUri.endsWith(":collection") || contextUri.endsWith(":collection:tracks");
	return contextUri.endsWith(`:${source.kind}:${source.id}`);
}

/** A download as it is on the car's disk (see downloadsOnDisk in musicDownloadMain). */
export interface DiskDownload { id: string; name: string; source?: DownloadSource; state: "downloading" | "complete" | "partial"; tracks: LocalTrack[] }

/**
 * Brings the library in line with downloads on disk. A download in progress shows with the songs saved so far and is
 * marked downloading; one that finished is added if the library lost it. A finished download replaces an older copy of
 * the same playlist, unless it is a partial one with fewer songs; while a new copy is downloading the older one stays.
 * With `complete`, `disk` is every download, so a downloading entry no longer on disk (cancelled) is dropped.
 * A finished download updated in place on disk keeps its entry and name, with its new songs. With `folders` (every
 * download folder on disk), a finished download whose folder is gone is dropped: its songs cannot play. That happens
 * when the car is switched off after a folder was deleted but before the library saved (two Liked Songs, 2026-12-09).
 * Returns the same array when nothing changed, the older copies that were replaced, whose files can go, and the songs an
 * update took out of a playlist (their files are deleted).
 */
export function syncDownloads(playlists: LocalPlaylist[], disk: DiskDownload[], complete: boolean, folders?: Set<string>): { playlists: LocalPlaylist[]; replaced: LocalPlaylist[]; dropped: Set<string> } {
	let next = playlists;
	const replaced: LocalPlaylist[] = [];
	const dropped = new Set<string>();
	const sameTracks = (a: LocalTrack[], b: LocalTrack[]) => a.length === b.length && a.every((t, i) => t.path === b[i].path);
	const upsert = (entry: LocalPlaylist) => {
		const at = next.findIndex(p => p.downloadId === entry.downloadId);
		if (at < 0) { next = [...next, entry]; return; }
		const current = next[at];
		if (!!current.downloading === !!entry.downloading && sameTracks(current.tracks, entry.tracks)) return;
		next = next.map((p, i) => i === at ? entry : p);
	};
	for (const item of disk) {
		if (!item.tracks.length) continue;
		const current = next.find(p => p.downloadId === item.id);
		// A finished download already in the library keeps its entry (and any name it was given), with its songs as on disk.
		if (current && !current.downloading && item.state !== "downloading") {
			if (sameTracks(current.tracks, item.tracks)) continue;
			const kept = new Set(item.tracks.map(t => t.path));
			for (const t of current.tracks) if (!kept.has(t.path)) dropped.add(t.path);
			next = next.map(p => p === current ? { ...current, tracks: item.tracks } : p);
			continue;
		}
		const entry: LocalPlaylist = { name: item.name, tracks: item.tracks, downloadId: item.id, ...(item.source ? { source: item.source } : {}), ...(item.state === "downloading" ? { downloading: true } : {}) };
		const old = next.find(p => p.downloadId && p.downloadId !== item.id && !p.downloading && sameSource(p.source, item.source));
		if (item.state === "downloading") { if (!old) upsert(entry); continue; }
		if (old && (item.state === "complete" || item.tracks.length >= old.tracks.length)) {
			replaced.push(old);
			next = next.filter(p => p !== old);
		}
		upsert(entry);
	}
	if (complete) {
		const ids = new Set(disk.filter(d => d.tracks.length).map(d => d.id));
		if (next.some(p => p.downloading && !ids.has(p.downloadId!))) next = next.filter(p => !p.downloading || ids.has(p.downloadId!));
		const gone = folders ? next.filter(p => p.downloadId && !p.downloading && !folders.has(p.downloadId) && !ids.has(p.downloadId)) : [];
		if (gone.length) {
			for (const p of gone) for (const t of p.tracks) dropped.add(t.path);
			next = next.filter(p => !gone.includes(p));
		}
	}
	return { playlists: next, replaced, dropped };
}
