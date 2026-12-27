import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { syncFolder, writeDurable } from "./durableFile";

/**
 * The saves that hold months of driving (trips, the explored map, Pac-Man), one JSON file each with the save before it beside
 * it (`.previous`). A power cut can leave a file empty or cut short, so:
 * - a damaged file is put aside (never deleted) and the earlier copy takes its place, so new driving is still saved;
 * - only a file that reads as whole ever becomes the earlier copy;
 * - a disk error is not damage: nothing is moved or replaced, and loading or saving is simply tried again later.
 */
export type SavedLoad =
	/** `recovered`: the file was damaged or gone, and this is the save before it. */
	| { status: "ok"; data: unknown; recovered?: true }
	/** `damaged`: there was a save, but neither it nor the one before it could be read. Both are kept beside it. */
	| { status: "missing"; damaged?: true }
	| { status: "error"; message: string };

/** The rolling copy of the previous save is refreshed at most this often, to spare the car's storage. */
const PREVIOUS_EVERY_MS = 10 * 60 * 1000;
/** Copies put aside are kept up to this many of each kind for each file. */
const KEEP_COPIES = 3;
const lastPrevious = new Map<string, number>();
/** Files brought back from their earlier copy and not saved since. Whoever loads first, the driver's own screen still hears of it. */
const recovered = new Set<string>();
const queues = new Map<string, Promise<unknown>>();

/** Work on the same file waits for its turn, so a slow write never lands after a newer one. */
export function inTurn<T>(file: string, work: () => Promise<T>): Promise<T> {
	const next = (queues.get(file) ?? Promise.resolve()).then(work);
	queues.set(file, next.catch((): void => undefined));
	return next;
}

/** A file's text, or null if there is no such file. Any other trouble reading it is thrown: it is not the same as no file. */
export async function readText(file: string): Promise<string | null> {
	try { return await readFile(file, "utf8"); } catch (cause) {
		if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw cause;
	}
}

/** What a save holds, or undefined if it is damaged. Every save is an object, so an empty or cut-off file never passes. */
export function parseSave(text: string | null): object | undefined {
	if (!text) return undefined;
	try {
		const data = JSON.parse(text) as unknown;
		return data && typeof data === "object" ? data : undefined;
	} catch { return undefined; }
}

/** Keeps the fullest copy of a kind (it holds the most driving) and the newest others; the rest go, so they cannot fill the disk. */
export async function pruneCopies(file: string, kind: "damaged" | "before-shrink"): Promise<void> {
	try {
		const start = `${basename(file)}.${kind}-`;
		const names = (await readdir(dirname(file))).filter(name => name.startsWith(start));
		if (names.length <= KEEP_COPIES) return;
		const copies = await Promise.all(names.map(async name => ({ path: join(dirname(file), name), time: Number(name.slice(start.length)) || 0, size: (await stat(join(dirname(file), name))).size })));
		copies.sort((a, b) => b.time - a.time);
		const fullest = copies.reduce((best, copy) => copy.size > best.size ? copy : best);
		for (const copy of copies.filter(item => item !== fullest).slice(KEEP_COPIES - 1)) await rm(copy.path, { force: true });
	} catch (cause) { console.warn("Old copies not tidied:", cause); }
}

/** Moves a damaged file out of the way, so it can be looked at later and is never written over. */
export async function setAside(file: string): Promise<void> {
	await rename(file, `${file}.damaged-${Date.now()}`);
	await syncFolder(dirname(file));
	console.warn(`${basename(file)} was damaged; put aside.`);
	await pruneCopies(file, "damaged");
}

/** Loads a save, bringing back the one before it if this one is damaged or gone. Call it in turn. */
export async function loadSaved(file: string): Promise<SavedLoad> {
	try {
		const text = await readText(file);
		const data = parseSave(text);
		if (data) return recovered.has(file) ? { status: "ok", data, recovered: true } : { status: "ok", data };
		// Read before anything is moved: if the disk will not give it up now, everything stays as it is for the next try.
		const previousFile = `${file}.previous`;
		const previousText = await readText(previousFile);
		const previous = parseSave(previousText);
		if (text !== null) await setAside(file);
		if (previous) {
			recovered.add(file);
			// If this fails the earlier copy is still where it was, and the next save writes the whole file anyway.
			await writeDurable(file, previousText!).catch((cause: unknown) => console.error(`${basename(file)} not put back:`, cause));
			return { status: "ok", data: previous, recovered: true };
		}
		if (previousText !== null) await setAside(previousFile);
		return text === null && previousText === null ? { status: "missing" } : { status: "missing", damaged: true };
	} catch (cause) { return { status: "error", message: String(cause) }; }
}

/** Saves the whole file, first keeping what it replaces every so often. Call it in turn. Throws if it is not safely on the disk. */
export async function writeSaved(file: string, data: string): Promise<void> {
	await mkdir(dirname(file), { recursive: true });
	const last = lastPrevious.get(file);
	// The first save of each run always looks, so whatever an earlier run left is checked before it is replaced. The clock is one
	// that never jumps: the car's own can, once it has a signal.
	if (last === undefined || performance.now() - last > PREVIOUS_EVERY_MS) {
		const current = await readText(file);
		if (parseSave(current)) { await writeDurable(`${file}.previous`, current!); lastPrevious.set(file, performance.now()); }
		else if (current !== null) await setAside(file);
	}
	await writeDurable(file, data);
	recovered.delete(file);
}

/** Deletes a save and its earlier copy (which would otherwise bring it back). Call it in turn. */
export async function deleteSaved(file: string): Promise<void> {
	await rm(`${file}.previous`, { force: true });
	await rm(file, { force: true });
	lastPrevious.delete(file);
	recovered.delete(file);
}
