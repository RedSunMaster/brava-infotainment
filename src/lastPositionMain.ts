import { app, ipcMain } from "electron";
import { readFileSync } from "fs";
import { open, rename } from "fs/promises";
import { join } from "path";
import { parseLastPosition, positionToSave, type Fix, type LastPosition } from "./lib/lastPosition";

const file = () => join(app.getPath("userData"), "last-position.json");
let saved: LastPosition | null | undefined;
let writing = false;
/** The way the car last drove: a receiver standing still gives no heading, or a random one. */
let heading: number | null = null;

function read(): LastPosition | null {
	if (saved === undefined) {
		try { saved = parseLastPosition(readFileSync(file(), "utf8")); } catch { saved = null; /* The first start. */ }
	}
	return saved;
}

// The car's power is cut with the ignition: write a second file, flush it to the disk, then swap it in, so there is always a whole one.
async function write(position: LastPosition): Promise<void> {
	const target = file(), temporary = `${target}.tmp`;
	const handle = await open(temporary, "w", 0o600);
	try { await handle.writeFile(JSON.stringify(position)); await handle.sync(); } finally { await handle.close(); }
	await rename(temporary, target);
	if (process.platform === "win32") return;
	const dir = await open(app.getPath("userData"), "r");
	try { await dir.sync(); } finally { await dir.close(); }
}

/** Every report from the receiver comes through here; the ones worth keeping are saved. Simulated drives never reach this. */
export function rememberFix(fix: Fix & { track?: number | null }): void {
	if ((fix.speed ?? 0) > 1 && typeof fix.track === "number" && Number.isFinite(fix.track)) heading = fix.track;
	if (writing) return;
	const previous = read();
	const next = positionToSave(previous, fix, heading ?? previous?.heading ?? 0, Date.now());
	if (!next) return;
	saved = next;
	writing = true;
	write(next)
		.catch((error: unknown) => { saved = previous; console.warn("[GPS] could not save the last position:", error); })
		.finally(() => { writing = false; });
}

/** Asked for once, before the first frame is drawn, so it is answered at once. */
export function registerLastPositionIpc(): void {
	ipcMain.on("gps:last-position", (event) => { event.returnValue = read(); });
}
