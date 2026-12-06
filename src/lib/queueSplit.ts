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
