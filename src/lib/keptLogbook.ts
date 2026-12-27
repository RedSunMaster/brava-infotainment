/** The phone's logbook as the car keeps it between unpairing one phone and pairing the next. The car never reads what is in it. */
interface Kept { entries: { id?: unknown }[]; reminders: Record<string, unknown>; odometer: unknown; tags: Record<string, unknown> }

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const read = (value: unknown): Kept => {
	const { entries, reminders, odometer, tags } = object(value);
	return { entries: Array.isArray(entries) ? entries.filter((entry) => entry && typeof entry === "object") : [], reminders: object(reminders), odometer: odometer ?? null, tags: object(tags) };
};

/** Whether there is anything in it that someone typed in. */
export function hasRecords(value: unknown): boolean {
	const { entries, reminders, odometer, tags } = read(value);
	return entries.length > 0 || Object.keys(reminders).length > 0 || !!odometer || Object.keys(tags).length > 0;
}

/** Two logbooks as one. `current` is the newer: it wins where both say something. */
export function mergeBooks(current: unknown, kept: unknown): Kept {
	const now = read(current), before = read(kept);
	const ids = new Set(now.entries.map((entry) => entry.id));
	return {
		// The relay takes up to 500.
		entries: [...now.entries, ...before.entries.filter((entry) => !ids.has(entry.id))].slice(0, 500),
		reminders: { ...before.reminders, ...now.reminders },
		odometer: now.odometer ?? before.odometer,
		tags: { ...before.tags, ...now.tags },
	};
}
