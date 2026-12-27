/** Changing the logbook without losing what another phone has saved to it since this one last looked. */
import { EMPTY, type Book } from "../src/lib/logbook";
import { KEPT_HEADER } from "./cache";
import type { Api } from "./api";

const TRIES = 4;

/** `kept` is the phone's own copy, which may be out of date and so is never saved over the real one. */
export async function readLogbook(api: Api): Promise<{ book: Book; kept: boolean; updated: number }> {
	const response = await api("/logbook");
	if (!response.ok) throw new Error();
	const { value, updated } = (await response.json()) as { value: Book | null; updated?: number | null };
	return { book: value ?? EMPTY, kept: response.headers.has(KEPT_HEADER), updated: updated ?? 0 };
}

/**
 * Makes a change to the logbook as it is now, not as it was when the form was drawn. `change` may be run more than once, if
 * another phone saves at the same moment. Returns the logbook as saved, or why it was not.
 */
export async function editLogbook(api: Api, change: (book: Book) => Book): Promise<Book | "offline" | "failed"> {
	try {
		for (let tried = 0; tried < TRIES; tried++) {
			const { book, kept, updated } = await readLogbook(api);
			if (kept) return "offline";
			const next = change(book);
			const response = await api(`/logbook?basedOn=${updated}`, { method: "PUT", body: JSON.stringify(next) });
			if (response.ok) return next;
			if (response.status !== 409) return "failed";
		}
	} catch { /* Lost on the way. */ }
	return "failed";
}
