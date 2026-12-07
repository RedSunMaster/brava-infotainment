import type { SpotifyQueueItem } from "../hooks/useSpotify";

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

export const sameSource = (a?: DownloadSource, b?: DownloadSource) => !!a && !!b && a.kind === b.kind && a.id === b.id;

/** Whether a Spotify playback context (such as spotify:playlist:ID) refers to this download. */
export function matchesContext(source: DownloadSource | undefined, contextUri: string | null | undefined): boolean {
	if (!source || !contextUri) return false;
	if (source.kind === "liked") return contextUri.endsWith(":collection") || contextUri.endsWith(":collection:tracks");
	return contextUri.endsWith(`:${source.kind}:${source.id}`);
}
