/**
 * Spotify does not say which queued songs were added by hand, only that they play first. So the car remembers what was added from it:
 * the songs at the front of the queue that are on that list are "added by you". Anything no longer at the front has been played or
 * cleared, and is dropped from the list.
 */
export function splitQueue<T extends { uri: string }>(next: T[], pending: string[]): { added: T[]; rest: T[] } {
	const left = [...pending];
	let count = 0;
	for (const item of next) {
		const at = left.indexOf(item.uri);
		if (at < 0) break;
		left.splice(at, 1);
		count++;
	}
	return { added: next.slice(0, count), rest: next.slice(count) };
}

/** How many "next" presses reach a queued song: its place now, taking the one nearest to where it was shown. 0 if it has gone. */
export function skipsTo(next: { uri: string }[], uri: string, shownAt: number): number {
	let best = -1;
	next.forEach((item, i) => { if (item.uri === uri && (best < 0 || Math.abs(i - shownAt) < Math.abs(best - shownAt))) best = i; });
	return best + 1;
}

/** A jump of this many songs or fewer is done with "next" presses while shuffle is on, which keeps the shuffled order as it is. */
export const MAX_SKIPS = 3;

/**
 * How to reach a queued song that is `count` presses away. Starting the playlist or album at the song is one request, which plays it
 * at once; every "next" press has to wait until Spotify shows it took effect (about a second each through Spotify's servers). With
 * shuffle off that start gives exactly the same order, so it is used for any jump past the next song. With shuffle on it would
 * reshuffle, so short jumps press "next". Songs added from the car are not part of the context, so they are always reached by pressing.
 */
export function jumpMethod(count: number, addedCount: number, contextUri: string | null | undefined, shuffle = true): "skip" | "context" | "liked" {
	if (count <= (shuffle ? MAX_SKIPS : 1) || count <= addedCount || !contextUri) return "skip";
	if (/^spotify:(user:[^:]+:)?collection(:tracks)?$/.test(contextUri)) return "liked";
	if (/^spotify:(playlist|album):/.test(contextUri)) return "context";
	return "skip";
}

/**
 * Presses "next" `count` times to reach the tapped song, waiting for each press to change the song playing before the next one, so
 * presses are never merged or run past the song. `order` is the song playing then the queue, as read just before. `playing` says what
 * plays now (straight from the in-app player when it is the one playing, so without a round trip to Spotify). Stops as soon as the
 * tapped song plays, and gives up if the player stops responding or ends up somewhere that is not on the way.
 */
export async function stepToQueued(options: {
	uri: string;
	count: number;
	order: string[];
	playing: () => Promise<string[] | null>;
	press: () => Promise<void>;
	wait: (ms: number) => Promise<void>;
	pollMs?: number;
	settleMs?: number;
}): Promise<void> {
	const { uri, count, order, playing, press, wait, pollMs = 150, settleMs = 4000 } = options;
	for (let at = 0; at < count;) {
		const before = order[at];
		await press();
		// The same song twice in a row cannot be told apart by what is playing: give that press a moment instead.
		if (order[at + 1] === before) { await wait(800); at++; continue; }
		let now: string[] | null = null;
		for (let waited = 0; waited < settleMs; waited += pollMs) {
			await wait(pollMs);
			now = await playing();
			if (now && !now.includes(before)) break;
		}
		if (!now || now.includes(before)) throw new Error("Spotify did not respond. Try again.");
		if (now.includes(uri)) return;
		// Usually one song on; if Spotify doubled a press, carry on from wherever it went.
		const reached = order.findIndex((item, i) => i > at && i <= count && now!.includes(item));
		if (reached < 0) throw new Error("Spotify did not reach that song. Try again.");
		at = reached;
	}
}
