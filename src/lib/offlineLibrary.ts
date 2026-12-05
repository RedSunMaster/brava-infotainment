import type { SpotifyQueueItem } from "../hooks/useSpotify";

export interface DownloadSource { kind: "playlist" | "album" | "liked"; id: string; name: string }
type FetchPage = (kind: DownloadSource["kind"], id: string, albumArt: string, offset: number) => Promise<{ items: SpotifyQueueItem[]; nextOffset: number | null }>;

export async function fetchAllTracks(fetchPage: FetchPage, source: DownloadSource, albumArt = ""): Promise<SpotifyQueueItem[]> {
	const all: SpotifyQueueItem[] = [];
	let offset: number | null = 0;
	do {
		const page = await fetchPage(source.kind, source.kind === "liked" ? "" : source.id, albumArt, offset);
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
