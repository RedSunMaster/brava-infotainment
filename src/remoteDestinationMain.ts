import { app, ipcMain } from "electron";
import { randomBytes } from "crypto";
import { existsSync, readFileSync, unlinkSync } from "fs";
import { join } from "path";
import { gzipSync } from "zlib";
import { syncFolder, writeDurable } from "./durableFile";
import { inTurn as inFileTurn, parseSave, readText } from "./savedFile";
import { hasRecords, mergeBooks } from "./lib/keptLogbook";

/**
 * The car's side of "send to car" and the stats the phone shows (see relay/worker.mjs). It runs here, not on the screen, so the pairing code stays in a
 * private file. BRAVA_RELAY_URL points it somewhere else, for testing.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** How long to wait before trying again to put the logbook back. */
const RESTORE_MS = 30000;

export function registerRemoteDestinationIpc(): void {
	const relay = () => (process.env.BRAVA_RELAY_URL ?? "https://brava.mcnut.net").replace(/\/+$/, "");
	const codeFile = () => join(app.getPath("userData"), "pairing-code");
	const readCode = (): string | null => {
		try { return existsSync(codeFile()) ? readFileSync(codeFile(), "utf8").trim() || null : null; } catch { return null; }
	};
	// The phone's logbook, kept here from unpairing until the next phone is paired: the relay has the only other copy.
	const logbookFile = () => join(app.getPath("userData"), "kept-logbook.json");
	const readLogbook = (): unknown => {
		try { return existsSync(logbookFile()) ? JSON.parse(readFileSync(logbookFile(), "utf8")) as unknown : null; } catch { return null; }
	};
	const remove = async (file: string) => {
		if (!existsSync(file)) return;
		unlinkSync(file);
		await syncFolder(app.getPath("userData"));
	};
	const state = () => ({ available: !!relay(), code: readCode(), url: relay(), logbookKept: hasRecords(readLogbook()) });
	/** A request with the pairing code. */
	const ask = async (code: string, path: string, method = "GET", body?: string, timeout = 8000) => {
		const response = await fetch(`${relay()}/${path}`, { method, headers: { authorization: `Bearer ${code}` }, body, signal: AbortSignal.timeout(timeout) });
		// The relay has ended this code, but the car lost power or signal before it could forget it. No phone can use it now.
		if (response.status === 410 && readCode() === code) await remove(codeFile());
		if (response.ok) restoreLogbook();
		return response;
	};
	// Pairing, unpairing and putting the logbook back go one at a time: the logbook must never go to a code being ended.
	let turn: Promise<unknown> = Promise.resolve();
	const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
		const run = turn.then(work, work);
		turn = run;
		return run;
	};
	let restoreAfter = 0;
	/** Puts a kept logbook back once the relay is answering, adding to anything the phone has already entered. */
	const restoreLogbook = () => {
		if (Date.now() < restoreAfter || !existsSync(logbookFile())) return;
		restoreAfter = Date.now() + RESTORE_MS;
		void inTurn(async () => {
			const code = readCode(), kept = readLogbook();
			if (!code || !hasRecords(kept)) return;
			try {
				const response = await ask(code, "logbook");
				if (!response.ok) return;
				const { value, updated } = await response.json() as { value: unknown; updated: number | null };
				// Refused if the phone has saved since, and then tried again with what it saved.
				if ((await ask(code, `logbook?basedOn=${updated ?? 0}`, "PUT", JSON.stringify(mergeBooks(value, kept)))).ok) await remove(logbookFile());
			} catch { /* No internet yet; tried again after another request works. */ }
		});
	};

	ipcMain.handle("remote:state", state);
	ipcMain.handle("remote:pair", () => inTurn(async () => {
		// Two taps on the button must not leave the first code, perhaps already scanned, behind.
		if (readCode()) return state();
		// 16 characters of 5 bits each; 256 divides evenly by 32, so no character is favoured.
		const code = Array.from(randomBytes(16), (byte) => ALPHABET[byte % 32]).join("");
		try { await writeDurable(codeFile(), code, 0o600); } catch { return { ...state(), error: "Could not save the pairing code. Try again." }; }
		restoreAfter = 0;
		restoreLogbook();
		return state();
	}));
	ipcMain.handle("remote:unpair", () => inTurn(async () => {
		// The code is kept if the relay cannot be told, so what it holds can still be removed later.
		const code = readCode();
		if (code) {
			try {
				// Unpairing deletes the logbook too, so nothing is removed until the car has a copy safely on its own disk.
				const response = await ask(code, "logbook");
				if (response.ok) {
					const book = mergeBooks((await response.json() as { value: unknown }).value, readLogbook());
					if (hasRecords(book)) {
						try { await writeDurable(logbookFile(), JSON.stringify(book), 0o600); } catch { return { ...state(), error: "Could not save the logbook on the car, so the phone is still paired. Try again." }; }
					}
				} else if (response.status !== 410) return { ...state(), error: "Could not get the logbook to keep, so the phone is still paired. Try again." };
				if (!(await ask(code, "car", "DELETE")).ok) return { ...state(), error: "Could not unpair. Try again." };
			} catch { return { ...state(), error: "Unpairing needs internet. Try again when connected." }; }
		}
		await remove(codeFile());
		return state();
	}));
	ipcMain.handle("remote:fetch", async () => {
		const code = readCode();
		if (!relay() || !code) return null;
		try {
			const response = await ask(code, "destination");
			return response.ok ? ((await response.json()) as { destination?: unknown }).destination ?? null : null;
		} catch { return null; /* No internet yet; asked again shortly. */ }
	});
	const upload = async (path: string, body: unknown) => {
		const code = readCode();
		if (!relay() || !code || typeof body !== "string") return false;
		try {
			return (await ask(code, path, "PUT", body, 20000)).ok;
		} catch { return false; }
	};
	// The other exchanges with the phone (see relay/extras.mjs). Only these paths, so the pairing code is not usable elsewhere.
	// The phone's logbook is only read here, for the WOF, rego and service reminders.
	ipcMain.handle("remote:request", async (_event, method: unknown, path: unknown, body: unknown) => {
		const code = readCode();
		if (!relay() || !code || typeof method !== "string" || typeof path !== "string" || !["GET", "PUT", "DELETE"].includes(method)
			|| !(/^(places|place-edits|history|music-library|music-requests|tracks|trip|watch)(\?id=[\w%.-]*)?$/.test(path) || (path === "logbook" && method === "GET"))) return { ok: false };
		try {
			const response = await ask(code, path, method, typeof body === "string" ? body : undefined, 20000);
			return { ok: response.ok, data: await response.json() as unknown };
		} catch { return { ok: false }; }
	});
	// Signing Spotify in from a phone, and Passenger DJ: these use their own keys, not the pairing code (see relay/guests.mjs).
	ipcMain.handle("remote:guests", async (_event, method: unknown, path: unknown, key: unknown, body: unknown) => {
		if (!relay() || typeof method !== "string" || typeof path !== "string" || typeof key !== "string" || !["GET", "PUT", "DELETE"].includes(method)
			|| !["spotify/code", "dj/host"].includes(path)) return { ok: false };
		try {
			const response = await fetch(`${relay()}/${path}`, { method, headers: { authorization: `Bearer ${key}` }, body: typeof body === "string" ? body : undefined, signal: AbortSignal.timeout(10000) });
			return { ok: response.ok, data: await response.json() as unknown };
		} catch { return { ok: false }; }
	});
	ipcMain.handle("remote:send-stats", (_event, body: unknown) => upload("stats", body));
	// The explored map grows with driving, so it goes compressed.
	ipcMain.handle("remote:send-fog", (_event, body: unknown) => typeof body === "string" ? upload("fog", JSON.stringify({ data: gzipSync(body).toString("base64") })) : false);
	ipcMain.handle("remote:send-location", (_event, body: unknown) => upload("location", body));
	// Destinations the driver has put off until the trip ends. The relay holds only one, which the next one sent replaces.
	const keptFile = () => join(app.getPath("userData"), "kept-destinations.json");
	const readKept = async (): Promise<{ id: string }[]> => {
		const kept = parseSave(await readText(keptFile()));
		return Array.isArray(kept) ? kept.filter(item => typeof item?.id === "string") : [];
	};
	ipcMain.handle("remote:kept", () => inFileTurn(keptFile(), readKept));
	ipcMain.handle("remote:keep", (_event, destination: { id: string }) => inFileTurn(keptFile(), async () => {
		await writeDurable(keptFile(), JSON.stringify([...(await readKept()).filter(item => item.id !== destination.id), destination]), 0o600);
	}));
	ipcMain.handle("remote:drop", (_event, id: unknown) => inFileTurn(keptFile(), async () => {
		const kept = await readKept(), left = kept.filter(item => item.id !== id);
		if (left.length < kept.length) await writeDurable(keptFile(), JSON.stringify(left), 0o600);
	}));
	ipcMain.handle("remote:done", async (_event, id: unknown) => {
		const code = readCode();
		if (!relay() || !code || typeof id !== "string") return;
		try { await ask(code, `destination?id=${encodeURIComponent(id)}`, "DELETE"); } catch { /* Removed the next time it is fetched. */ }
	});
}
