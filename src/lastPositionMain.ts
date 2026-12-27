import { app, ipcMain } from "electron";
import { readFileSync } from "fs";
import { join } from "path";
import { writeDurable } from "./durableFile";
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

/** Every report from the receiver comes through here; the ones worth keeping are saved. Simulated drives never reach this. */
export function rememberFix(fix: Fix & { track?: number | null }): void {
	if ((fix.speed ?? 0) > 1 && typeof fix.track === "number" && Number.isFinite(fix.track)) heading = fix.track;
	if (writing) return;
	const previous = read();
	const next = positionToSave(previous, fix, heading ?? previous?.heading ?? 0, Date.now());
	if (!next) return;
	saved = next;
	writing = true;
	writeDurable(file(), JSON.stringify(next), 0o600)
		.catch((error: unknown) => { saved = previous; console.warn("[GPS] could not save the last position:", error); })
		.finally(() => { writing = false; });
}

/** Asked for once, before the first frame is drawn, so it is answered at once. */
export function registerLastPositionIpc(): void {
	ipcMain.on("gps:last-position", (event) => { event.returnValue = read(); });
}
