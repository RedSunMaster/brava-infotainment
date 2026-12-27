import { app } from "electron";
import { readlinkSync, unlinkSync } from "fs";
import { basename, join } from "path";

/** The name of the program a running process is, or null if there is no such process. Linux only. */
function programOf(pid: number): string | null {
	// Only the name: each update is in a folder of its own. One deleted under a running copy is marked so.
	try { return basename(readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, "")); } catch { return null; }
}

/**
 * Whether Chromium's lock (a link to "computer-pid") was left by a copy that is no longer running: the car's power is cut without
 * the app closing. Chromium sees to that itself, but not if the computer's name has changed since, and then the app would never
 * start again.
 */
export function lockIsStale(holder: string, program: (pid: number) => string | null, self: number): boolean {
	const pid = Number(/-(\d+)$/.exec(holder)?.[1]);
	if (!pid || pid === self) return true;
	const other = program(pid);
	return other === null || other !== program(self);
}

/**
 * True if this is the only copy of the app using this data folder. Two would write over each other's trips and maps. A copy started
 * with another --user-data-dir has a lock of its own, and one run from the project (npm start) is never stopped.
 */
export function onlyCopy(): boolean {
	if (!app.isPackaged || app.requestSingleInstanceLock()) return true;
	if (process.platform !== "linux") return false;
	const link = (name: string) => join(app.getPath("userData"), name);
	try {
		if (!lockIsStale(readlinkSync(link("SingletonLock")), programOf, process.pid)) return false;
		unlinkSync(link("SingletonLock"));
	} catch { /* Gone by now: the copy that had it has closed. */ }
	return app.requestSingleInstanceLock();
}
