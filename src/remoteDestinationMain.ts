import { app, ipcMain } from "electron";
import { randomBytes } from "crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { gzipSync } from "zlib";

/**
 * The car's side of "send to car" and the stats the phone shows (see relay/worker.mjs). It runs here, not on the screen, so the pairing code stays in a
 * private file. BRAVA_RELAY_URL points it somewhere else, for testing.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function registerRemoteDestinationIpc(): void {
	const relay = () => (process.env.BRAVA_RELAY_URL ?? "https://brava.mcnut.net").replace(/\/+$/, "");
	const codeFile = () => join(app.getPath("userData"), "pairing-code");
	const readCode = (): string | null => {
		try { return existsSync(codeFile()) ? readFileSync(codeFile(), "utf8").trim() || null : null; } catch { return null; }
	};
	const state = () => ({ available: !!relay(), code: readCode(), url: relay() });
	const request = (code: string, query = "", method = "GET") =>
		fetch(`${relay()}/destination${query}`, { method, headers: { authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(8000) });

	ipcMain.handle("remote:state", state);
	ipcMain.handle("remote:pair", () => {
		// 16 characters of 5 bits each; 256 divides evenly by 32, so no character is favoured.
		writeFileSync(codeFile(), Array.from(randomBytes(16), (byte) => ALPHABET[byte % 32]).join(""), { mode: 0o600 });
		return state();
	});
	ipcMain.handle("remote:unpair", async () => {
		// The code is kept if the relay cannot be told, so what it holds can still be removed later.
		const code = readCode();
		if (code) {
			try {
				const response = await fetch(`${relay()}/car`, { method: "DELETE", headers: { authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(8000) });
				if (!response.ok) return { ...state(), error: "Could not unpair. Try again." };
			} catch { return { ...state(), error: "Unpairing needs internet. Try again when connected." }; }
		}
		if (existsSync(codeFile())) unlinkSync(codeFile());
		return state();
	});
	ipcMain.handle("remote:fetch", async () => {
		const code = readCode();
		if (!relay() || !code) return null;
		try {
			const response = await request(code);
			return response.ok ? ((await response.json()) as { destination?: unknown }).destination ?? null : null;
		} catch { return null; /* No internet yet; asked again shortly. */ }
	});
	const upload = async (path: string, body: unknown) => {
		const code = readCode();
		if (!relay() || !code || typeof body !== "string") return false;
		try {
			return (await fetch(`${relay()}/${path}`, { method: "PUT", headers: { authorization: `Bearer ${code}` }, body, signal: AbortSignal.timeout(20000) })).ok;
		} catch { return false; }
	};
	// The other exchanges with the phone (see relay/extras.mjs). Only these paths, so the pairing code is not usable elsewhere.
	// The phone's logbook is only read, for the WOF, rego and service reminders.
	ipcMain.handle("remote:request", async (_event, method: unknown, path: unknown, body: unknown) => {
		const code = readCode();
		if (!relay() || !code || typeof method !== "string" || typeof path !== "string" || !["GET", "PUT", "DELETE"].includes(method)
			|| !(/^(places|place-edits|history|music-library|music-requests|tracks|trip|watch)(\?id=[\w%.-]*)?$/.test(path) || (path === "logbook" && method === "GET"))) return { ok: false };
		try {
			const response = await fetch(`${relay()}/${path}`, { method, headers: { authorization: `Bearer ${code}` }, body: typeof body === "string" ? body : undefined, signal: AbortSignal.timeout(20000) });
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
	ipcMain.handle("remote:done", async (_event, id: unknown) => {
		const code = readCode();
		if (!relay() || !code || typeof id !== "string") return;
		try { await request(code, `?id=${encodeURIComponent(id)}`, "DELETE"); } catch { /* It expires on its own. */ }
	});
}
