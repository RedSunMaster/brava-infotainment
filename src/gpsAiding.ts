import { app } from "electron";
import { createConnection } from "net";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DBD_POLL, iniPosition, iniTime, isDbd, parseAiding, UbxParser, type GpsAiding } from "./lib/ubx";

/**
 * The GPS receiver has no backup battery, so every time the car is switched off it forgets the satellite almanac, the time and
 * where it was, and the next start searches the whole sky. While there is a good fix this saves the receiver's satellite database
 * to disk; at the next start, before there is a fix, it gives that database back along with the time and the last position.
 * Everything goes through gpsd's own socket (the way ubxtool does it), so gpsd keeps owning the receiver.
 */

const GPSD_PORT = 2947;
/** Wait this long into a steady fix (the receiver has by then collected fresh ephemeris) before saving. */
const FIRST_SAVE_AFTER_MS = 90_000;
const SAVE_EVERY_MS = 15 * 60_000;
const MIN_SATELLITES = 5;
/** How far off the saved position and the clock might be. */
const POSITION_ACCURACY_M = 5000;
const TIME_ACCURACY_S = 5;
const WRITE_GAP_MS = 25;
const DUMP_QUIET_MS = 2000;
const DUMP_MAX_MS = 12_000;

const file = () => join(app.getPath("userData"), "gps-aiding.json");

export interface AidingInput {
	device: string | null;
	mode: number;
	lat: number | null;
	lon: number | null;
	alt: number | null;
	used: number;
}

let restored = false;
let busy = false;
let steadySince: number | null = null;
let lastSave = 0;
let report: (text: string) => void = () => {};

export function setAidingReporter(fn: (text: string) => void) { report = fn; }

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function openRaw(): Promise<ReturnType<typeof createConnection>> {
	return new Promise((resolve, reject) => {
		const sock = createConnection({ port: GPSD_PORT, host: "localhost" });
		sock.once("error", reject);
		sock.once("connect", () => { sock.off("error", reject); sock.on("error", () => sock.destroy()); sock.write('?WATCH={"enable":true,"raw":2}\n'); resolve(sock); });
	});
}

const send = (sock: ReturnType<typeof createConnection>, device: string, frame: Buffer) =>
	sock.write(`?DEVICE=${JSON.stringify({ path: device, hexdata: frame.toString("hex") })}\n`);

/** Asks the receiver for its whole database and returns the frames, or none if it did not answer. */
async function dump(device: string): Promise<Buffer[]> {
	const sock = await openRaw();
	const parser = new UbxParser();
	const frames: Buffer[] = [];
	let lastAt = 0;
	sock.on("data", (chunk: Buffer) => { for (const m of parser.push(chunk)) if (isDbd(m)) { frames.push(m.frame); lastAt = Date.now(); } });
	try {
		await wait(300);
		send(sock, device, DBD_POLL);
		const start = Date.now();
		while (Date.now() - start < DUMP_MAX_MS && (frames.length === 0 || Date.now() - lastAt < DUMP_QUIET_MS)) await wait(200);
	} finally { sock.destroy(); }
	return frames;
}

async function saveNow(input: AidingInput) {
	if (!input.device || input.lat === null || input.lon === null) return;
	const frames = await dump(input.device);
	if (frames.length === 0) { report("The receiver did not return its satellite database."); return; }
	const data: GpsAiding = { savedAt: Date.now(), lat: input.lat, lon: input.lon, alt: input.alt ?? 0, frames: frames.map((f) => f.toString("hex")) };
	const temp = `${file()}.tmp`;
	await writeFile(temp, JSON.stringify(data), "utf8");
	await rename(temp, file());
	lastSave = Date.now();
	report(`Saved ${frames.length} satellite database messages at ${clock(lastSave)}.`);
}

async function restoreNow(device: string) {
	const aiding = parseAiding(await readFile(file(), "utf8").catch((): null => null), Date.now());
	if (!aiding) { report("Nothing saved to restore yet. It saves after a steady fix."); return; }
	const sock = await openRaw();
	try {
		await wait(300);
		for (const hex of aiding.frames) { send(sock, device, Buffer.from(hex, "hex")); await wait(WRITE_GAP_MS); }
		send(sock, device, iniTime(new Date(), TIME_ACCURACY_S)); await wait(WRITE_GAP_MS);
		send(sock, device, iniPosition(aiding.lat, aiding.lon, aiding.alt, POSITION_ACCURACY_M)); await wait(WRITE_GAP_MS * 4);
	} finally { sock.destroy(); }
	const ageH = Math.round((Date.now() - aiding.savedAt) / 3_600_000);
	report(`Restored ${aiding.frames.length} satellite database messages, the time and the last position (saved ${ageH < 48 ? `${ageH} h` : `${Math.round(ageH / 24)} days`} ago).`);
}

/** Called with every position report. Restores once at start-up while there is no fix, and saves while there is a steady one. */
export function aidingUpdate(input: AidingInput, now = Date.now()) {
	if (busy || !input.device || process.platform !== "linux") return;
	if (!restored) {
		restored = true;
		// A receiver that already has a fix kept its memory (only the app restarted), so there is nothing to give back.
		if (input.mode < 2) {
			busy = true;
			void restoreNow(input.device).catch((e: unknown) => report(`Could not restore: ${e instanceof Error ? e.message : String(e)}`)).finally(() => { busy = false; });
			return;
		}
	}
	if (input.mode === 3 && input.used >= MIN_SATELLITES) {
		steadySince ??= now;
		if (now - steadySince >= FIRST_SAVE_AFTER_MS && now - lastSave >= SAVE_EVERY_MS) {
			busy = true;
			lastSave = now; // Also holds off a retry for a while if this fails.
			void saveNow(input).catch((e: unknown) => report(`Could not save: ${e instanceof Error ? e.message : String(e)}`)).finally(() => { busy = false; });
		}
	} else steadySince = null;
}
