import { app, ipcMain } from "electron";
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { writeDurable } from "./durableFile";
import { inTurn } from "./savedFile";

/**
 * A copy of the profile list and each driver's Home, Work and favourites, outside Chromium's storage (see profilesBackup in
 * lib/profiles.ts). Trips and explored maps are files named by profile id, so losing the list would lose track of all of them.
 */
const file = () => join(app.getPath("userData"), "profiles-backup.json");

function readBackup(): unknown {
	try { return JSON.parse(readFileSync(file(), "utf8")) as unknown; } catch { return null; }
}

/** The profiles there are trips for, the most recently driven first. */
function driveIds(): string[] {
	try {
		const folder = join(app.getPath("userData"), "drives");
		return readdirSync(folder)
			.map(name => ({ id: /^([a-z0-9_-]{1,40})\.json$/i.exec(name)?.[1], name }))
			.filter(item => item.id)
			.map(item => ({ id: item.id!, time: statSync(join(folder, item.name)).mtimeMs }))
			.sort((a, b) => b.time - a.time)
			.map(item => item.id);
	} catch { return []; }
}

export function registerProfilesBackupIpc(): void {
	// Asked for only when the profile list is missing, before anything is drawn, so it is answered at once.
	ipcMain.on("profiles:backup-read", (event) => { event.returnValue = { backup: readBackup(), driveIds: driveIds() }; });
	ipcMain.handle("profiles:backup-save", async (_event, data: unknown) => {
		if (typeof data !== "string") return false;
		await inTurn(file(), () => writeDurable(file(), data, 0o600));
		return true;
	});
}
