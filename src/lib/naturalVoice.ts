import { VoiceQueue } from "./voiceQueue";
import { sentences } from "./sentences";
import { DEFAULT_VOICE, isVoice, type VoiceName } from "./voiceFiles";

/**
 * The spoken voice for guidance, alerts and messages, made on the car itself: voiceMain.ts keeps its files and runs it, and
 * this decides what is made when, and plays it. The files are downloaded once, then it works with no signal.
 *
 * Text is made and played a sentence at a time, so the first words come quickly however long the message is.
 */

export type VoiceStatus = "idle" | "missing" | "downloading" | "loading" | "ready" | "failed";
type FileState = { state: "missing"; error?: string } | { state: "downloading"; percent: number } | { state: "ready" };
interface VoiceBridge {
	get: () => Promise<FileState>;
	download: () => Promise<void>;
	start: () => Promise<boolean>;
	make: (text: string, voice: VoiceName) => Promise<{ samples: Float32Array<ArrayBuffer>; sampleRate: number } | null>;
	onState: (listener: (state: FileState) => void) => () => void;
}
const bridge = () => (window as unknown as { electronVoice?: VoiceBridge }).electronVoice;

const VOICE_KEY = "brava-voice-name";
const CACHE_LIMIT = 80;
const URGENT = 0;
const BACKGROUND = 1000;
/** The gap between two sentences, or two parts of an instruction. */
const GAP_S = 0.03;

interface Job { id: number; text: string }

let status: VoiceStatus = "idle";
let percent = 0;
let failure: string | null = null;
let voice: VoiceName | null = null;
let watching = false;
let nextId = 0;
let busy = false;
let speech = 0;
const queue = new VoiceQueue<Job>();
const pending = new Map<number, (buffer: AudioBuffer | null) => void>();
const cache = new Map<string, Promise<AudioBuffer | null>>();
const jobIds = new Map<string, number>();
const listeners = new Set<() => void>();
let context: AudioContext | null = null;
let gain: GainNode | null = null;
let volume = 1;
let playing: AudioBufferSourceNode[] = [];
/** What is being said now, so sentences not made yet can be dropped when it is cut short. */
let saying: string[] = [];
/** Ends the speech under way for whoever is waiting on it. */
let cutShort: (() => void) | null = null;

function setStatus(next: VoiceStatus, error: string | null = null) {
	status = next;
	failure = error;
	listeners.forEach((listener) => listener());
}

function audioContext(): AudioContext {
	context ??= new AudioContext();
	return context;
}

/** Forgets everything made or waiting to be, for when the voice changes or stops. */
function forget() {
	queue.clear();
	pending.forEach((resolve) => resolve(null));
	pending.clear();
	cache.clear();
	jobIds.clear();
}

function fail(error: string) {
	console.warn("[voice] Natural voice unavailable:", error);
	forget();
	setStatus("failed", error);
}

function chosen(): VoiceName {
	if (!voice) {
		let saved: string | null = null;
		try { saved = localStorage.getItem(VOICE_KEY); } catch { /* Use the default. */ }
		voice = isVoice(saved) ? saved : DEFAULT_VOICE;
	}
	return voice;
}

/** The voice makes one clip at a time, so send the most urgent waiting phrase when it is free. */
function pump() {
	const make = bridge()?.make;
	if (busy || !make || status !== "ready") return;
	const job = queue.next();
	if (!job) return;
	busy = true;
	void make(job.text, chosen()).catch((): null => null).then((clip) => {
		let buffer: AudioBuffer | null = null;
		if (clip?.samples.length) {
			buffer = audioContext().createBuffer(1, clip.samples.length, clip.sampleRate);
			buffer.copyToChannel(clip.samples, 0);
		}
		pending.get(job.id)?.(buffer);
		pending.delete(job.id);
		busy = false;
		// Nothing made means the voice may have stopped: starting it again is quick when it has not.
		if (!clip) void start(); else pump();
	});
}

async function start() {
	const voices = bridge();
	if (!voices || status === "loading") return;
	setStatus("loading");
	const running = await voices.start().catch(() => false);
	if (!running) { fail("It could not be started."); return; }
	setStatus("ready");
	pump();
}

function follow(files: FileState) {
	if (files.state === "ready") { if (status !== "ready" && status !== "loading") void start(); return; }
	if (files.state === "downloading") { percent = files.percent; setStatus("downloading"); } else { forget(); setStatus("missing", files.error ?? null); }
}

export const naturalVoice = {
	get status(): VoiceStatus { return status; },
	get error(): string | null { return failure; },
	/** How much of the voice has been downloaded, 0 to 100, while the status is "downloading". */
	get percent(): number { return percent; },
	subscribe(listener: () => void): () => void {
		listeners.add(listener);
		return () => listeners.delete(listener);
	},

	/** Gets the voice ready if its files are here. Safe to call repeatedly, and tries again after a failure. */
	load(): void {
		if (status !== "idle" && status !== "failed") return;
		const voices = bridge();
		if (!voices) { setStatus("failed", "The voice needs the car app."); return; }
		if (!watching) { watching = true; voices.onState(follow); }
		void voices.get().then(follow, (error: unknown) => fail(String(error)));
	},

	/** Downloads the voice's files (about 400 MB, once), then gets it ready. */
	download(): void {
		this.load();
		if (status === "ready" || status === "loading" || status === "downloading") return;
		percent = 0;
		setStatus("downloading");
		void bridge()?.download();
	},

	/** Waits for the voice to stop getting ready, one way or the other. Does not wait for a download. */
	settled(withinMs: number): Promise<void> {
		const waiting = () => status === "loading" || status === "idle";
		if (!waiting()) return Promise.resolve();
		return new Promise((resolve) => {
			const done = () => { if (waiting()) return; window.clearTimeout(limit); listeners.delete(done); resolve(); };
			const limit = window.setTimeout(() => { listeners.delete(done); resolve(); }, withinMs);
			listeners.add(done);
		});
	},

	get voice(): VoiceName { return chosen(); },
	setVoice(next: VoiceName): void {
		if (next === chosen()) return;
		voice = next;
		try { localStorage.setItem(VOICE_KEY, next); } catch { /* Kept for this session only. */ }
		this.stop();
		forget();
		listeners.forEach((listener) => listener());
	},
	/** Reads the choice again, for when the active driver profile changes. */
	reload(): void {
		const before = chosen();
		voice = null;
		if (chosen() !== before) { this.stop(); forget(); }
		listeners.forEach((listener) => listener());
	},

	/** Makes (or reuses) the audio for a phrase. A lower `priority` is made sooner. Phrases asked for early wait for the voice. */
	prepare(text: string, priority = BACKGROUND): Promise<AudioBuffer | null> {
		if (status !== "ready" && status !== "loading") return Promise.resolve(null);
		const cached = cache.get(text);
		if (cached) {
			const id = jobIds.get(text);
			if (id != null) queue.promote((job) => job.id === id, priority);
			return cached;
		}
		const id = ++nextId;
		const request = new Promise<AudioBuffer | null>((resolve) => {
			pending.set(id, resolve);
			queue.push({ id, text }, priority);
		});
		cache.set(text, request);
		jobIds.set(text, id);
		pump();
		// A failed phrase is retried next time rather than staying cached as silence.
		void request.then((buffer) => {
			if (jobIds.get(text) === id) jobIds.delete(text);
			if (!buffer && cache.get(text) === request) cache.delete(text);
		});
		if (cache.size > CACHE_LIMIT) {
			const oldest = cache.keys().next().value;
			if (oldest !== undefined && !jobIds.has(oldest)) cache.delete(oldest);
		}
		return request;
	},

	/** Prepares phrases in order in the background, earliest first, up to `limit` sentences. */
	prepareAll(texts: string[], limit = Infinity): void {
		texts.flatMap(sentences).slice(0, limit).forEach((text, index) => void this.prepare(text, BACKGROUND + index));
	},

	/** Loudness of the voice, 0 to 1. Takes effect immediately, even mid-sentence. */
	setVolume(next: number): void {
		volume = Math.min(1, Math.max(0, Number.isFinite(next) ? next : 1));
		if (gain) gain.gain.value = volume;
	},

	/**
	 * Says `texts` in order. `onStart` is called when sound is about to begin, and `leadSeconds` later it does. "late" means it was
	 * not ready within `withinMs`, so nothing was said. A direction starts only once all of it is ready, or it could end after the
	 * turn; with `asReady` (a long message) each sentence is said as soon as it is made.
	 */
	async speak(texts: string[], { withinMs, asReady = false, leadSeconds = 0.02, onStart }: { withinMs: number; asReady?: boolean; leadSeconds?: number; onStart?: () => void }): Promise<"spoken" | "late" | "stopped"> {
		this.stop();
		const token = speech;
		const parts = texts.flatMap(sentences);
		saying = parts;
		const clips = parts.map((part, index) => this.prepare(part, URGENT + index));
		if (!clips.length) return "spoken";
		const enough = asReady ? clips[0].then(Boolean) : Promise.all(clips).then((made) => made.every(Boolean));
		const ready = await Promise.race([enough, new Promise<false>((resolve) => window.setTimeout(() => resolve(false), withinMs))]);
		if (token !== speech) return "stopped";
		if (!ready) return "late";
		const output = audioContext();
		await output.resume();
		if (token !== speech) return "stopped";
		if (!gain) { gain = output.createGain(); gain.connect(output.destination); }
		gain.gain.value = volume;
		onStart?.();
		const stopped = new Promise<void>((resolve) => { cutShort = resolve; });
		let at = output.currentTime + leadSeconds;
		let last: Promise<void> = Promise.resolve();
		for (const clip of clips) {
			const buffer = await Promise.race([clip, stopped]);
			if (token !== speech) return "stopped";
			if (!buffer) continue;
			at = Math.max(at, output.currentTime + 0.01);
			const source = output.createBufferSource();
			source.buffer = buffer;
			source.connect(gain);
			last = new Promise<void>((resolve) => { source.onended = () => { playing = playing.filter((item) => item !== source); resolve(); }; });
			source.start(at);
			playing.push(source);
			at += buffer.duration + GAP_S;
		}
		await Promise.race([last, stopped]);
		if (token !== speech) return "stopped";
		saying = [];
		return "spoken";
	},

	stop(): void {
		speech++;
		// The rest of a long message must not hold up the turn that has just interrupted it.
		const unsaid = new Set(saying);
		saying = [];
		// Forgotten in the same step: what interrupts it often has some of the same phrases, and must not be given these empty ones.
		for (const job of queue.remove((waiting) => unsaid.has(waiting.text))) { cache.delete(job.text); jobIds.delete(job.text); pending.get(job.id)?.(null); pending.delete(job.id); }
		for (const source of playing) {
			try { source.stop(); } catch { /* Already finished. */ }
		}
		playing = [];
		cutShort?.();
		cutShort = null;
	},
};
