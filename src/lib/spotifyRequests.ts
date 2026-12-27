// How the app talks to Spotify over a car's connection: which problems pass by themselves, how long to wait before asking again,
// and how often to ask what is playing.

export const OFFLINE = "No internet connection.";
export const BUSY = "Spotify is busy. Try again shortly.";
export const UNREACHABLE = "Spotify could not be reached. Try again shortly.";

/** True for a problem that goes away by itself. It is taken off the screen as soon as any request works, and reconnecting does not help. */
export const isPassing = (message: string | null | undefined): boolean => message === OFFLINE || message === BUSY || message === UNREACHABLE;

/** What to say when Spotify answers with an error. */
export function refusal(status: number): string {
	if (status === 404) return "No Spotify playback device is active.";
	if (status === 429) return BUSY;
	if (status === 403) return "Spotify needs more permission for this. Reconnect when parked.";
	return status >= 500 ? UNREACHABLE : "Spotify could not complete this action.";
}

/**
 * How long to stop asking after Spotify says "busy" (429): as long as it says in Retry-After. If it does not say (or the page is not
 * allowed to see it), a few seconds, longer each time in a row.
 */
export function busyHoldMs(retryAfter: string | null, inARow: number): number {
	const seconds = retryAfter?.trim() ? Number(retryAfter) : NaN;
	if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1, seconds) * 1000;
	return Math.min(5_000 * 2 ** Math.max(0, inARow - 1), 60_000);
}

/** For this long after a play, skip or other command, what is playing is checked every second so the change shows. */
const SETTLING_MS = 10_000;

/**
 * How long to wait between asking Spotify's servers what is playing. Only used while the in-app player is not the one playing: that one
 * is read directly, without the network. The car's own music pauses Spotify, so it counts as nothing playing.
 */
export function pollInterval({ failures, sinceCommandMs, playing }: { failures: number; sinceCommandMs: number; playing: boolean }): number {
	if (failures > 0) return Math.min(5_000 * 2 ** (failures - 1), 30_000);
	if (sinceCommandMs < SETTLING_MS) return 1_000;
	return playing ? 4_000 : 15_000;
}

const FIRST_RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 60_000;

/**
 * Renews the access token, trying again for as long as the failure is one that may pass (a dead spot, a server error). Stops when it
 * works or Spotify refuses. Returns a function that gives up.
 */
export function renewUntilDone(renew: () => Promise<string | null>, mayPass: () => boolean, onToken: (token: string) => void): () => void {
	let stopped = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const attempt = (delay: number): void => {
		void renew().then((token) => {
			if (stopped) return;
			if (token) onToken(token);
			else if (mayPass()) timer = setTimeout(() => attempt(Math.min(delay * 2, LONGEST_RETRY_MS)), delay);
		});
	};
	attempt(FIRST_RETRY_MS);
	return () => { stopped = true; clearTimeout(timer); };
}

/** Reads a list to its end, or to `max` items. Fails as a whole if any page does, so half a list is never taken for all of it. */
export async function readPages<T>(readPage: (offset: number) => Promise<{ items?: T[]; next?: string | null } | null>, max: number): Promise<T[]> {
	const all: T[] = [];
	for (let offset = 0; offset < max;) {
		const page = await readPage(offset);
		if (!Array.isArray(page?.items)) throw new Error(UNREACHABLE);
		all.push(...page.items);
		offset += page.items.length;
		if (!page.next || !page.items.length) break;
	}
	return all.slice(0, max);
}
