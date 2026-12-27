import { open, rename, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Saves a file so that it survives the car's power being cut with the ignition: the new text goes in a second file, is
 * flushed to the disk, and only then takes the real one's name. A plain write or an unflushed rename can come back as an
 * empty file (seen on the car, 2026-12-08).
 */
export async function writeDurable(path: string, data: string | Uint8Array, mode?: number): Promise<void> {
	const temporary = `${path}.tmp`;
	const file = await open(temporary, "w", mode);
	try { await file.writeFile(data); await file.sync(); } finally { await file.close(); }
	await rename(temporary, path);
	await syncFolder(dirname(path));
}

/** Flushes a folder's own list of names, so a file just renamed or removed stays that way. Windows does not allow it. */
export async function syncFolder(path: string): Promise<void> {
	if (process.platform === "win32") return;
	let folder: FileHandle | undefined;
	try { folder = await open(path, "r"); await folder.sync(); } catch { /* Best effort: the file itself is already flushed. */ } finally { await folder?.close(); }
}
