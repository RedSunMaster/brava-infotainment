import { app, ipcMain, utilityProcess, type BrowserWindow, type UtilityProcess } from "electron";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { syncFolder } from "./durableFile";
import { DEFAULT_VOICE, isVoice, VOICE_BYTES, VOICE_FILES, VOICE_SOURCE, type VoiceFile } from "./lib/voiceFiles";

/**
 * The natural voice's main-process half: keeps its files (about 400 MB, downloaded once and kept in the app's data folder, so
 * it starts with no signal) and runs voiceProcess.js, which makes the speech.
 */
export type VoiceState = { state: "missing"; error?: string } | { state: "downloading"; percent: number } | { state: "ready" };

const RETRY_MS = 15_000;
/** Goes in a row that got no further before the download gives up, to be started again from Settings or the next start. */
const MAX_STUCK = 5;
/** With no data for this long the connection is taken as dead, and the download carries on from where it was. */
const STALL_MS = 20_000;
const SYNC_EVERY = 8 * 1024 * 1024;
const START_LIMIT_MS = 60_000;
/** A phrase that takes this long means the process is stuck. */
const SPEAK_LIMIT_MS = 45_000;

const folder = () => join(app.getPath("userData"), "voice");
const local = (file: VoiceFile) => join(folder(), basename(file.path));
const sizeOf = (path: string) => stat(path).then((found) => found.size, () => 0);
const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); });

async function checksum(path: string): Promise<string> {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
	return hash.digest("hex");
}

/** One go at one file, carrying on from what is already here. It takes its real name only once it has been checked. */
async function fetchFile(file: VoiceFile, onBytes: (bytes: number) => void): Promise<void> {
	const target = local(file), part = `${target}.part`;
	let have = await sizeOf(part);
	if (have > file.size) { await rm(part, { force: true }); have = 0; }
	onBytes(have);
	if (have < file.size) {
		const abort = new AbortController();
		let stall = setTimeout(() => abort.abort(), STALL_MS);
		try {
			const response = await fetch(VOICE_SOURCE + file.path, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: abort.signal });
			if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
			if (response.status !== 206) have = 0;
			const out = await open(part, have ? "a" : "w");
			try {
				let unflushed = 0;
				for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
					clearTimeout(stall);
					stall = setTimeout(() => abort.abort(), STALL_MS);
					await out.writeFile(chunk);
					have += chunk.length;
					unflushed += chunk.length;
					// Flushed as it goes, so switching the car off loses little of it.
					if (unflushed >= SYNC_EVERY) { await out.sync(); unflushed = 0; }
					onBytes(have);
				}
				await out.sync();
			} finally { await out.close(); }
		} finally { clearTimeout(stall); }
	}
	if (await sizeOf(part) < file.size) throw new Error("The connection dropped.");
	if (await checksum(part) !== file.sha256) { await rm(part, { force: true }); throw new Error("A downloaded file was damaged."); }
	await rename(part, target);
	await syncFolder(folder());
}

const missingFiles = async () => {
	const sizes = await Promise.all(VOICE_FILES.map((file) => sizeOf(local(file))));
	return VOICE_FILES.filter((file, index) => sizes[index] !== file.size);
};

export function registerVoiceIpc(window: () => BrowserWindow | null): void {
	let state: VoiceState = { state: "missing" };
	let downloading: Promise<void> | null = null;
	const set = (next: VoiceState) => {
		if (JSON.stringify(next) === JSON.stringify(state)) return;
		state = next;
		const current = window();
		if (current && !current.isDestroyed()) current.webContents.send("voice:state", state);
	};

	const download = () => downloading ??= (async () => {
		await mkdir(folder(), { recursive: true });
		let stuck = 0, furthest = 0;
		for (;;) {
			const left = await missingFiles();
			if (!left.length) { set({ state: "ready" }); return; }
			const done = VOICE_BYTES - left.reduce((sum, file) => sum + file.size, 0);
			let reached = done;
			const report = (bytes: number) => { reached = done + bytes; set({ state: "downloading", percent: Math.min(99, Math.floor(reached / VOICE_BYTES * 100)) }); };
			try { await fetchFile(left[0], report); stuck = 0; } catch (error) {
				console.warn("[voice] download interrupted:", error instanceof Error ? error.message : error);
				stuck = reached > furthest ? 0 : stuck + 1;
				if (stuck >= MAX_STUCK) { set({ state: "missing", error: "The download stopped. Check the connection and try again." }); return; }
				await wait(RETRY_MS);
			}
			furthest = Math.max(furthest, reached);
		}
	})().catch((error: unknown) => set({ state: "missing", error: `The voice could not be saved: ${error instanceof Error ? error.message : String(error)}` })).finally(() => { downloading = null; });

	// ── Making speech ────────────────────────────────────────────────────────
	type Clip = { samples: Float32Array; sampleRate: number };
	let child: UtilityProcess | null = null;
	let started: Promise<boolean> | null = null;
	let nextId = 0;
	const waiting = new Map<number, (clip: Clip | null) => void>();
	const settle = (id: number, clip: Clip | null) => { waiting.get(id)?.(clip); waiting.delete(id); };

	const start = () => started ??= new Promise<boolean>((resolve) => {
		// Packaged, the process and its native runtime sit beside the app (see forge.config.ts); in development, in the source.
		const script = app.isPackaged ? join(process.resourcesPath, "voice", "voiceProcess.js") : join(app.getAppPath(), "src", "voice", "voiceProcess.js");
		const running = utilityProcess.fork(script, [], { serviceName: "Brava voice", stdio: ["ignore", "ignore", "pipe"] });
		child = running;
		let complaint = "";
		running.stderr?.on("data", (text: Buffer) => { complaint = (complaint + text.toString()).slice(-600); });
		const end = (error: string) => {
			if (child !== running) return;
			console.warn("[voice] the natural voice stopped:", error);
			child = null; started = null;
			for (const id of [...waiting.keys()]) settle(id, null);
			running.kill();
			resolve(false);
		};
		const limit = setTimeout(() => end("it took too long to start"), START_LIMIT_MS);
		running.on("exit", (code) => { clearTimeout(limit); end(`exit code ${code} ${complaint.trim()}`); });
		running.on("message", (message: { type: string; id: number; error?: string } & Clip) => {
			if (message.type === "ready") { clearTimeout(limit); resolve(true); }
			else if (message.type === "failed") { clearTimeout(limit); end(message.error ?? "unknown"); void recheck(); }
			else if (message.type === "audio") settle(message.id, { samples: message.samples, sampleRate: message.sampleRate });
			else if (message.type === "error") { console.warn("[voice] could not say a phrase:", message.error); settle(message.id, null); }
		});
		running.postMessage({ type: "init", folder: folder(), voice: DEFAULT_VOICE });
	});

	/** A power cut can leave a file of the right size with the wrong contents. Only a file that fails its check is removed. */
	async function recheck() {
		for (const file of VOICE_FILES) {
			if (await sizeOf(local(file)) === file.size && await checksum(local(file)) !== file.sha256) {
				await rm(local(file), { force: true });
				set({ state: "missing", error: "Part of the voice was damaged and needs downloading again." });
			}
		}
	}

	ipcMain.handle("voice:get", async (): Promise<VoiceState> => {
		if (!downloading && !(await missingFiles()).length) set({ state: "ready" });
		return state;
	});
	ipcMain.handle("voice:download", () => { void download(); });
	ipcMain.handle("voice:start", async () => !(await missingFiles()).length && start());
	ipcMain.handle("voice:make", async (_event, text: unknown, voice: unknown): Promise<Clip | null> => {
		if (typeof text !== "string" || !text.trim() || !isVoice(voice) || !(await started)) return null;
		const id = ++nextId;
		return new Promise<Clip | null>((resolve) => {
			const limit = setTimeout(() => { settle(id, null); child?.kill(); }, SPEAK_LIMIT_MS);
			waiting.set(id, (clip) => { clearTimeout(limit); resolve(clip); });
			child?.postMessage({ type: "speak", id, text: text.slice(0, 400), voice });
		});
	});
	app.on("before-quit", () => { child?.kill(); });
}
