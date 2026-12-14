export type RepeatMode = "off" | "all" | "one";
export const nextRepeat = (mode: RepeatMode): RepeatMode => mode === "off" ? "all" : mode === "all" ? "one" : "off";

export function shuffled<T>(items: T[]): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
	return out;
}

/** What follows `index`. Without shuffle, playback runs to the end of the list. */
export function upcoming<T>(tracks: T[], index: number, shuffle: boolean): T[] {
	return shuffle ? shuffled(tracks.filter((_, i) => i !== index)) : tracks.slice(index + 1);
}

/** The next track and the queue left after it. Repeat-all starts the list again once the queue is empty. */
export function advance<T>(queue: T[], list: T[], repeat: RepeatMode, shuffle: boolean): { track: T | null; queue: T[] } {
	const source = queue.length ? queue : repeat === "all" ? (shuffle ? shuffled(list) : list) : [];
	const [track, ...rest] = source;
	return { track: track ?? null, queue: rest };
}

/** The song before `current` in the list, for going back when nothing has been played before it. Shuffled playback has no such order. */
export function preceding<T extends { path: string }>(list: T[], current: T, repeat: RepeatMode, shuffle: boolean): T | null {
	if (shuffle) return null;
	const index = list.findIndex(track => track.path === current.path);
	if (index > 0) return list[index - 1];
	return index === 0 && repeat === "all" && list.length > 1 ? list[list.length - 1] : null;
}
