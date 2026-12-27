import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createMasterVolume, outputLevel, type SystemMixer } from "../lib/masterVolume";
import { createVoiceLevels } from "../lib/voiceLevels";
import {
	channelMix,
	createSoundPosition,
	createToneEq,
	type SpeakerWiring,
	type ToneEq,
} from "../lib/soundPosition";

interface ElectronAudio {
	get(): Promise<{ level: number; muted: boolean } | null>;
	setLevel(level: number): Promise<boolean>;
	setChannels?(channels: number[]): Promise<boolean>;
	setMonoMix?(enabled: boolean): Promise<boolean>;
	setEq?(eq: ToneEq): Promise<boolean>;
	setMuted(muted: boolean): Promise<boolean>;
}
const rawBridge = (): ElectronAudio | null => (typeof window === "undefined" ? null : ((window as unknown as { electronAudio?: ElectronAudio }).electronAudio ?? null));
const storage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

/** One master volume, sound position, tone EQ, and set of voice levels for the whole app. */
export const soundPosition = createSoundPosition(storage());
export const toneEq = createToneEq(storage());
export const voiceLevels = createVoiceLevels(storage());

// Wrap the Electron audio bridge so master volume changes preserve the active channel balance/fader.
const mixerBridge = (): SystemMixer | null => {
	const audio = rawBridge();
	if (!audio) return null;
	return {
		get: () => audio.get(),
		setLevel: async (level: number) => {
			if (audio.setChannels) {
				return audio.setChannels(channelMix(level, soundPosition.get()).levels);
			}
			return audio.setLevel(level);
		},
		setMuted: (muted: boolean) => audio.setMuted(muted),
	};
};

export const masterVolume = createMasterVolume(storage(), mixerBridge());

// Coalesced real-time sync loop: slider/puck drags send the latest value immediately once the in-flight IPC finishes,
// never dropping the final resting value and only re-checking mono-mix when wiring changes or on periodic reconcile.
let syncingAudio = false;
let wiringDirty = true;
let positionDirty = true;
let eqDirty = true;
let lastWiring: SpeakerWiring = soundPosition.get().wiring;

async function flushAudio(reconcile = false) {
	const audio = rawBridge();
	if (!audio || !masterVolume.get().system) return;
	if (reconcile) {
		wiringDirty = true;
		positionDirty = true;
		eqDirty = true;
	}
	if (syncingAudio) return;
	syncingAudio = true;
	try {
		while (wiringDirty || positionDirty || eqDirty) {
			if (wiringDirty) {
				wiringDirty = false;
				const wantMono = soundPosition.get().wiring === "front-back";
				if (audio.setMonoMix) await audio.setMonoMix(wantMono);
			}
			if (positionDirty) {
				positionDirty = false;
				const pos = soundPosition.get();
				if (audio.setChannels) {
					const out = outputLevel(masterVolume.get().level);
					await audio.setChannels(channelMix(out, pos).levels);
				}
			}
			if (eqDirty) {
				eqDirty = false;
				if (audio.setEq) await audio.setEq(toneEq.get());
			}
		}
	} finally {
		syncingAudio = false;
	}
}

let started = false;
// There is no mute button any more, so a mute saved by an older version is cleared: it would be silence with no way to undo it.
function start() {
	if (started) return;
	started = true;
	const unmute = () => { if (masterVolume.get().muted) masterVolume.setMuted(false); };
	unmute();
	if (!rawBridge()) return;
	soundPosition.subscribe(() => {
		const nextWiring = soundPosition.get().wiring;
		if (nextWiring !== lastWiring) {
			lastWiring = nextWiring;
			wiringDirty = true;
		}
		positionDirty = true;
		void flushAudio(false);
	});
	toneEq.subscribe(() => {
		eqDirty = true;
		void flushAudio(false);
	});
	const reconcile = async () => {
		await masterVolume.connect();
		unmute();
		await flushAudio(true);
		window.setTimeout(reconcile, masterVolume.get().system ? 10_000 : 2_000);
	};
	void reconcile();
}

/**
 * Takes up the active driver's position, tone and voice levels. Switching profile swaps what is in storage and remounts the app, but
 * these stores outlive the remount: without this the last driver's sound stays, and the next change writes it over the new driver's.
 */
function loadDriverSound() {
	soundPosition.reload();
	toneEq.reload();
	voiceLevels.reload();
}

/** The dock always uses this, so it runs again on every profile switch. */
export function useMasterVolume() {
	// Start first: it is what passes a changed tone or position on to the output.
	useEffect(() => { start(); loadDriverSound(); }, []);
	const state = useSyncExternalStore(masterVolume.subscribe, masterVolume.get, masterVolume.get);
	return { ...state, setLevel: (level: number) => masterVolume.setLevel(level), setMuted: (muted: boolean) => masterVolume.setMuted(muted), toggleMute: () => masterVolume.toggleMute() };
}

export function useVoiceLevels() {
	const levels = useSyncExternalStore(voiceLevels.subscribe, voiceLevels.get, voiceLevels.get);
	return { levels, setLevel: voiceLevels.set };
}

export function useSoundPosition() {
	useEffect(start, []);
	const state = useSyncExternalStore(soundPosition.subscribe, soundPosition.get, soundPosition.get);
	const master = useSyncExternalStore(masterVolume.subscribe, masterVolume.get, masterVolume.get);
	const mix = useMemo(() => channelMix(outputLevel(master.level), state), [master.level, state]);
	return {
		state,
		mix,
		system: master.system,
		setWiring: (wiring: SpeakerWiring) => soundPosition.setWiring(wiring),
		setPosition: (x: number, y: number) => soundPosition.setPosition(x, y),
		reset: () => soundPosition.reset(),
	};
}

export function useToneEq() {
	useEffect(start, []);
	const eq = useSyncExternalStore(toneEq.subscribe, toneEq.get, toneEq.get);
	const master = useSyncExternalStore(masterVolume.subscribe, masterVolume.get, masterVolume.get);
	return {
		eq,
		system: master.system,
		setBand: (band: keyof ToneEq, db: number) => toneEq.setBand(band, db),
		setAll: (next: ToneEq) => toneEq.setAll(next),
		reset: () => toneEq.reset(),
	};
}
