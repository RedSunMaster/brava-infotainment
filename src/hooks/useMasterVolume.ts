import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createMasterVolume, outputLevel, type SystemMixer } from "../lib/masterVolume";
import { createVoiceLevels } from "../lib/voiceLevels";
import { channelMix, createSoundPosition, type SpeakerWiring } from "../lib/soundPosition";

interface ElectronAudio {
	get(): Promise<{ level: number; muted: boolean } | null>;
	setLevel(level: number): Promise<boolean>;
	setChannels?(channels: number[]): Promise<boolean>;
	setMonoMix?(enabled: boolean): Promise<boolean>;
	setMuted(muted: boolean): Promise<boolean>;
}
const rawBridge = (): ElectronAudio | null => (typeof window === "undefined" ? null : ((window as unknown as { electronAudio?: ElectronAudio }).electronAudio ?? null));
const storage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

/** One master volume, sound position, and set of voice levels for the whole app. */
export const soundPosition = createSoundPosition(storage());
export const voiceLevels = createVoiceLevels(storage());

// Wrap the Electron audio bridge so master volume changes preserve the active channel balance/fader.
const mixerBridge = (): SystemMixer | null => {
	const audio = rawBridge();
	if (!audio) return null;
	return {
		get: () => audio.get(),
		setLevel: async (level: number) => {
			const pos = soundPosition.get();
			if (audio.setChannels && (pos.x !== 0 || pos.y !== 0)) {
				return audio.setChannels(channelMix(level, pos).levels);
			}
			return audio.setLevel(level);
		},
		setMuted: (muted: boolean) => audio.setMuted(muted),
	};
};

export const masterVolume = createMasterVolume(storage(), mixerBridge());

let syncingPosition = false;
let lastMono: boolean | null = null;
async function syncSoundPosition() {
	const audio = rawBridge();
	if (!audio || syncingPosition || !masterVolume.get().system) return;
	syncingPosition = true;
	try {
		const pos = soundPosition.get();
		const wantMono = pos.wiring === "front-back";
		if (audio.setMonoMix && lastMono !== wantMono) {
			if (await audio.setMonoMix(wantMono)) lastMono = wantMono;
		}
		if (audio.setChannels) {
			const out = outputLevel(masterVolume.get().level);
			await audio.setChannels(channelMix(out, pos).levels);
		}
	} finally {
		syncingPosition = false;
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
	soundPosition.subscribe(() => { void syncSoundPosition(); });
	const reconcile = async () => {
		await masterVolume.connect();
		unmute();
		await syncSoundPosition();
		window.setTimeout(reconcile, masterVolume.get().system ? 10_000 : 2_000);
	};
	void reconcile();
}

export function useMasterVolume() {
	useEffect(start, []);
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
