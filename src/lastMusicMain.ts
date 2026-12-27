import { app, ipcMain } from "electron";
import { readFileSync } from "fs";
import { join } from "path";
import { writeDurable } from "./durableFile";
import { MAX_PROFILES } from "./lib/profiles";

/** What the car's own music was playing for each driver profile (see lib/lastMusic.ts), written so that it survives the power being cut. */
const file = () => join(app.getPath("userData"), "last-music.json");
let saved: Map<string, unknown> | undefined;
let writing = false, changed = false;

function read(): Map<string, unknown> {
	if (!saved) {
		saved = new Map();
		try {
			const data = JSON.parse(readFileSync(file(), "utf8")) as unknown;
			if (data && typeof data === "object") saved = new Map(Object.entries(data));
		} catch { /* The first start, or a damaged file: the music just starts afresh. */ }
	}
	return saved;
}

/** One write at a time; whatever changed meanwhile goes in the next one, so skipping through songs is not a write for each. */
async function write(): Promise<void> {
	changed = true;
	if (writing) return;
	writing = true;
	while (changed) {
		changed = false;
		await writeDurable(file(), JSON.stringify(Object.fromEntries(read())), 0o600).catch((error: unknown) => console.warn("[music] could not save what is playing:", error));
	}
	writing = false;
}

export function registerLastMusicIpc(): void {
	ipcMain.handle("last-music:get", (_event, profile: unknown) => read().get(String(profile)) ?? null);
	ipcMain.on("last-music:set", (_event, profile: unknown, music: unknown) => {
		if (typeof profile !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(profile)) return;
		const all = read();
		if (!all.delete(profile) && !music) return;
		if (music) all.set(profile, music);
		// Profiles that have been deleted make way.
		while (all.size > MAX_PROFILES) all.delete(all.keys().next().value!);
		void write();
	});
}
