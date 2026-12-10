/**
 * Cabin sound position (balance / fader) and speaker wiring mode.
 *
 * Supports three physical amp layouts:
 * - "stereo":     Standard 2-channel L/R speakers (1D left ↔ right balance).
 * - "front-back": 2-channel amp rewired with L = front speakers and R = rear speakers
 *                 (1D front ↔ back fader; Linux PipeWire/PulseAudio mono-sums stereo first).
 * - "quad":       4-channel amp / USB 5.1 DAC with independent FL, FR, RL, RR channels (full 2D).
 */

export type SpeakerWiring = "stereo" | "front-back" | "quad";

export const SPEAKER_WIRINGS: readonly { id: SpeakerWiring; label: string; hint: string }[] = [
	{
		id: "front-back",
		label: "Front / Back",
		hint: "2-channel amp with L wired to front speakers and R wired to rear speakers. Audio is summed to mono so neither side is lost.",
	},
	{
		id: "stereo",
		label: "Stereo (L/R)",
		hint: "Standard 2-channel left and right speakers. Shifts balance left or right.",
	},
	{
		id: "quad",
		label: "4-Channel",
		hint: "Four independent speaker channels (FL, FR, RL, RR) for full front/back and left/right positioning.",
	},
];

export interface SoundPositionState {
	wiring: SpeakerWiring;
	/** -1 = full Left, 0 = center, +1 = full Right (active in stereo & quad). */
	x: number;
	/** -1 = full Back, 0 = center, +1 = full Front (active in front-back & quad). */
	y: number;
}

export interface ChannelMix {
	/** Relative multipliers (0..1) per output channel. */
	gains: number[];
	/** Per-channel percentage (0..100) scaled by the master output ceiling. */
	levels: number[];
	/** Human-readable channel breakdown for the UI. */
	labels: { name: string; percent: number }[];
}

export interface PositionPreset {
	id: string;
	label: string;
	x: number;
	y: number;
}

export const WIRING_KEY = "brava-sound-wiring";
export const POSITION_KEY = "brava-sound-position";

export const DEFAULT_WIRING: SpeakerWiring = "front-back";
export const DEFAULT_POSITION: SoundPositionState = { wiring: DEFAULT_WIRING, x: 0, y: 0 };

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export const isSpeakerWiring = (value: unknown): value is SpeakerWiring =>
	value === "stereo" || value === "front-back" || value === "quad";

const clampAxis = (value: number): number => {
	if (!Number.isFinite(value)) return 0;
	const clamped = Math.max(-1, Math.min(1, value));
	// Snap tiny near-zero offsets to exact center so the UI and mixer stay clean.
	return Math.abs(clamped) < 0.04 ? 0 : Math.round(clamped * 100) / 100;
};

/** Constrain (x, y) to the axes the active speaker wiring can actually drive. */
export function constrainPosition(wiring: SpeakerWiring, x: number, y: number): { x: number; y: number } {
	if (wiring === "front-back") return { x: 0, y: clampAxis(y) };
	if (wiring === "stereo") return { x: clampAxis(x), y: 0 };
	return { x: clampAxis(x), y: clampAxis(y) };
}

/**
 * Constant-power panning law along one axis (-1..+1): pos² + neg² = 1 everywhere.
 * Keeps total acoustic loudness (and summed L+R subwoofer level) even across Balanced (~71%/71%)
 * and full Front/Rear (100%/0%) instead of spiking in the middle.
 */
const positiveGain = (axis: number): number => Math.sin(((axis + 1) / 2) * (Math.PI / 2));
const negativeGain = (axis: number): number => Math.cos(((axis + 1) / 2) * (Math.PI / 2));

/** Computes per-channel gains and output percentages for a given master output level (0..100). */
export function channelMix(masterOutputPct: number, state: SoundPositionState): ChannelMix {
	const master = Math.max(0, Math.min(100, Number.isFinite(masterOutputPct) ? masterOutputPct : 0));
	const { x, y } = constrainPosition(state.wiring, state.x, state.y);

	if (state.wiring === "front-back") {
		const front = positiveGain(y);
		const rear = negativeGain(y);
		const gains = [front, rear];
		return {
			gains,
			levels: gains.map((g) => Math.round(master * g)),
			labels: [
				{ name: "Front (L)", percent: Math.round(front * 100) },
				{ name: "Rear (R)", percent: Math.round(rear * 100) },
			],
		};
	}

	if (state.wiring === "stereo") {
		const left = negativeGain(x);
		const right = positiveGain(x);
		const gains = [left, right];
		return {
			gains,
			levels: gains.map((g) => Math.round(master * g)),
			labels: [
				{ name: "Left", percent: Math.round(left * 100) },
				{ name: "Right", percent: Math.round(right * 100) },
			],
		};
	}

	const front = positiveGain(y);
	const rear = negativeGain(y);
	const left = negativeGain(x);
	const right = positiveGain(x);
	const gains = [front * left, front * right, rear * left, rear * right];
	return {
		gains,
		levels: gains.map((g) => Math.round(master * g)),
		labels: [
			{ name: "FL", percent: Math.round(gains[0] * 100) },
			{ name: "FR", percent: Math.round(gains[1] * 100) },
			{ name: "RL", percent: Math.round(gains[2] * 100) },
			{ name: "RR", percent: Math.round(gains[3] * 100) },
		],
	};
}

/** Quick presets tailored to the active speaker wiring (NZ right-hand drive: Driver is front-right). */
export function presetsForWiring(wiring: SpeakerWiring): PositionPreset[] {
	if (wiring === "front-back") {
		return [
			{ id: "front", label: "Front focus", x: 0, y: 0.65 },
			{ id: "center", label: "Balanced", x: 0, y: 0 },
			{ id: "rear", label: "Rear focus", x: 0, y: -0.65 },
		];
	}
	if (wiring === "stereo") {
		return [
			{ id: "left", label: "Left", x: -0.6, y: 0 },
			{ id: "center", label: "Balanced", x: 0, y: 0 },
			{ id: "right", label: "Driver (R)", x: 0.6, y: 0 },
		];
	}
	return [
		{ id: "driver", label: "Driver", x: 0.55, y: 0.55 },
		{ id: "front", label: "Front", x: 0, y: 0.65 },
		{ id: "center", label: "Balanced", x: 0, y: 0 },
		{ id: "rear", label: "Rear", x: 0, y: -0.65 },
	];
}

export function describePosition(state: SoundPositionState): string {
	const { x, y } = constrainPosition(state.wiring, state.x, state.y);
	const parts: string[] = [];
	if (y !== 0) parts.push(`${y > 0 ? "Front" : "Rear"} ${Math.round(Math.abs(y) * 100)}%`);
	if (x !== 0) parts.push(`${x > 0 ? "Right" : "Left"} ${Math.round(Math.abs(x) * 100)}%`);
	return parts.length ? parts.join(" · ") : "Balanced";
}

function read(storage: StorageLike | null, key: string): string | null {
	try {
		return storage?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

function write(storage: StorageLike | null, key: string, value: string): void {
	try {
		storage?.setItem(key, value);
	} catch {
		/* Kept for this session only. */
	}
}

function loadState(storage: StorageLike | null): SoundPositionState {
	const rawWiring = read(storage, WIRING_KEY);
	const wiring: SpeakerWiring = isSpeakerWiring(rawWiring) ? rawWiring : DEFAULT_WIRING;
	let x = 0;
	let y = 0;
	try {
		const parsed = JSON.parse(read(storage, POSITION_KEY) ?? "null") as { x?: unknown; y?: unknown } | null;
		if (parsed && typeof parsed === "object") {
			if (typeof parsed.x === "number") x = parsed.x;
			if (typeof parsed.y === "number") y = parsed.y;
		}
	} catch {
		/* Fall back to centered. */
	}
	return { wiring, ...constrainPosition(wiring, x, y) };
}

export function createSoundPosition(storage: StorageLike | null) {
	let state: SoundPositionState = loadState(storage);
	const listeners = new Set<() => void>();
	const emit = () => listeners.forEach((listener) => listener());
	const commit = (next: SoundPositionState) => {
		if (next.wiring === state.wiring && next.x === state.x && next.y === state.y) return;
		state = next;
		write(storage, WIRING_KEY, state.wiring);
		write(storage, POSITION_KEY, JSON.stringify({ x: state.x, y: state.y }));
		emit();
	};

	return {
		get(): SoundPositionState {
			return state;
		},
		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		setWiring(wiring: SpeakerWiring): void {
			if (!isSpeakerWiring(wiring)) return;
			commit({ wiring, ...constrainPosition(wiring, state.x, state.y) });
		},
		setPosition(x: number, y: number): void {
			commit({ wiring: state.wiring, ...constrainPosition(state.wiring, x, y) });
		},
		reset(): void {
			commit({ wiring: state.wiring, x: 0, y: 0 });
		},
		reload(): void {
			const next = loadState(storage);
			if (next.wiring === state.wiring && next.x === state.x && next.y === state.y) return;
			state = next;
			emit();
		},
	};
}

export type SoundPositionStore = ReturnType<typeof createSoundPosition>;

// ── 3-band Tone / EQ (Bass, Mid, Treble) ─────────────────────────────────────

export interface ToneEq {
	/** Low-shelf gain around 120 Hz, in dB (-12 to +6). */
	bass: number;
	/** Mid peaking gain around 1 kHz, in dB (-12 to +6). */
	mid: number;
	/** High-shelf gain around 6 kHz, in dB (-12 to +6). */
	treble: number;
}

export const EQ_KEY = "brava-sound-eq";
export const EQ_MIN_DB = -12;
export const EQ_MAX_DB = 6;
export const DEFAULT_EQ: ToneEq = { bass: 0, mid: 0, treble: 0 };

export const EQ_PRESETS: readonly { id: string; label: string; eq: ToneEq }[] = [
	{ id: "less-bass", label: "Less bass", eq: { bass: -6, mid: 0, treble: 0 } },
	{ id: "flat", label: "Flat", eq: { bass: 0, mid: 0, treble: 0 } },
	{ id: "vocal", label: "Vocal", eq: { bass: -3, mid: 3, treble: 2 } },
	{ id: "warm", label: "Warm", eq: { bass: 3, mid: 0, treble: -1 } },
];

const clampDb = (value: unknown): number => {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, Math.round(value)));
};

export const isFlatEq = (eq: ToneEq): boolean => eq.bass === 0 && eq.mid === 0 && eq.treble === 0;

export const formatDb = (db: number): string => (db > 0 ? `+${db} dB` : `${db} dB`);

function loadEq(storage: StorageLike | null): ToneEq {
	try {
		const parsed = JSON.parse(read(storage, EQ_KEY) ?? "null") as Partial<ToneEq> | null;
		if (parsed && typeof parsed === "object") {
			return { bass: clampDb(parsed.bass), mid: clampDb(parsed.mid), treble: clampDb(parsed.treble) };
		}
	} catch {
		/* Start flat. */
	}
	return { ...DEFAULT_EQ };
}

export function createToneEq(storage: StorageLike | null) {
	let state: ToneEq = loadEq(storage);
	const listeners = new Set<() => void>();
	const emit = () => listeners.forEach((listener) => listener());
	const commit = (next: ToneEq) => {
		const clamped: ToneEq = { bass: clampDb(next.bass), mid: clampDb(next.mid), treble: clampDb(next.treble) };
		if (clamped.bass === state.bass && clamped.mid === state.mid && clamped.treble === state.treble) return;
		state = clamped;
		write(storage, EQ_KEY, JSON.stringify(state));
		emit();
	};

	return {
		get(): ToneEq {
			return state;
		},
		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		setBand(band: keyof ToneEq, db: number): void {
			commit({ ...state, [band]: db });
		},
		setAll(eq: ToneEq): void {
			commit(eq);
		},
		reset(): void {
			commit(DEFAULT_EQ);
		},
		reload(): void {
			const next = loadEq(storage);
			if (next.bass === state.bass && next.mid === state.mid && next.treble === state.treble) return;
			state = next;
			emit();
		},
	};
}

export type ToneEqStore = ReturnType<typeof createToneEq>;

