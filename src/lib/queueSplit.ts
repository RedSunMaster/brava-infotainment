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

/** A jump of this many songs or fewer is done with "next" presses, which keeps a shuffled order as it is. */
export const MAX_SKIPS = 3;

/**
 * How to reach a queued song that is `count` presses away. Far down a playlist or album, starting that context at the song is one
 * request and cannot land on the wrong song; many "next" presses can be dropped or doubled by Spotify. Songs added from the car
 * are not part of the context, so they are always reached by pressing "next".
 */
export function jumpMethod(count: number, addedCount: number, contextUri: string | null | undefined): "skip" | "context" | "liked" {
	if (count <= MAX_SKIPS || count <= addedCount || !contextUri) return "skip";
	if (/^spotify:(user:[^:]+:)?collection(:tracks)?$/.test(contextUri)) return "liked";
	if (/^spotify:(playlist|album):/.test(contextUri)) return "context";
	return "skip";
}

type QueueRead = { now: { uri: string } | null; next: { uri: string }[] } | null;

/**
 * Presses "next" one at a time until the tapped song plays, waiting for each press to change the song before the next one, so
 * presses are never merged or run past the song. Gives up if the song leaves the queue or the player stops responding.
 */
export async function stepToQueued(options: {
	uri: string;
	shownAt: number;
	read: () => Promise<QueueRead>;
	press: () => Promise<void>;
	wait: (ms: number) => Promise<void>;
	settleAttempts?: number;
}): Promise<void> {
	const { uri, read, press, wait, settleAttempts = 12 } = options;
	let state = await read();
	let at = options.shownAt;
	let remaining = state ? skipsTo(state.next, uri, at) : 0;
	if (!remaining) throw new Error("That song is no longer in the queue.");
	for (let presses = 0; remaining > 0; presses++) {
		if (presses > options.shownAt + 5) throw new Error("Spotify did not reach that song. Try again.");
		const before = state?.now?.uri ?? null;
		const nextUp = state?.next[0]?.uri ?? null;
		await press();
		let moved = false;
		for (let attempt = 0; attempt < settleAttempts && !moved; attempt++) {
			await wait(250);
			state = await read();
			const now = state?.now?.uri ?? null;
			// A song queued twice in a row looks the same before and after; then the queue head shows the move.
			moved = now !== before || (now === nextUp && state?.next[0]?.uri !== nextUp);
		}
		if (!moved) throw new Error("Spotify did not respond. Try again.");
		if (state?.now?.uri === uri && remaining === 1) return;
		at = Math.max(0, remaining - 2);
		remaining = state ? skipsTo(state.next, uri, at) : 0;
		if (!remaining) {
			if (state?.now?.uri === uri) return;
			throw new Error("That song is no longer in the queue.");
		}
	}
}
