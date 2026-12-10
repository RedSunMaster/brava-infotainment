import { execFile } from "node:child_process";
import { app, ipcMain } from "electron";

/**
 * System output volume and channel balance/fader for the car's audio output. Uses `pactl`, which both PulseAudio and
 * PipeWire (pipewire-pulse, the default on current Ubuntu and Fedora) provide. Off Linux, or without pactl, every call
 * reports "not available" and the app falls back to scaling its own sound.
 *
 * In Front/Back wiring mode (a 2-channel amp with L = front speakers, R = rear speakers), `set-mono-mix` loads a 1-channel
 * `module-remap-sink` on top of the real hardware sink so stereo audio is summed to mono before hitting the hardware sink's
 * independent L (front) and R (rear) channel gains.
 */
const DEFAULT_SINK = "@DEFAULT_SINK@";
const MONO_SINK = "brava_mono_mix";

let monoModuleId: string | null = null;
let hardwareSink: string | null = null;

function pactl(args: string[]): Promise<string | null> {
	return new Promise((resolve) => {
		// LC_ALL=C keeps the output in a fixed English format that parseVolume/parseMute understand.
		execFile("pactl", args, { timeout: 3000, env: { ...process.env, LC_ALL: "C" } }, (error, stdout) => resolve(error ? null : stdout));
	});
}

/** "Volume: front-left: 32768 /  50% / -18.06 dB, front-right: ..." → 50 (max across channels). */
export function parseVolume(output: string): number | null {
	const matches = [...output.matchAll(/(\d+)%/g)];
	if (!matches.length) return null;
	return Math.min(100, Math.max(...matches.map((m) => Number(m[1]))));
}
/** "Mute: yes" → true */
export function parseMute(output: string): boolean | null {
	const match = /Mute:\s*(yes|no)/i.exec(output);
	return match ? match[1].toLowerCase() === "yes" : null;
}

/** Resolves the real hardware sink name, never returning our own mono-mix virtual sink. */
async function resolveTargetSink(): Promise<string> {
	const current = (await pactl(["get-default-sink"]))?.trim() ?? "";
	if (current && current !== MONO_SINK) {
		hardwareSink = current;
		return current;
	}
	return hardwareSink || DEFAULT_SINK;
}

async function unloadMonoMix(): Promise<void> {
	if (monoModuleId) {
		await pactl(["unload-module", monoModuleId]);
		monoModuleId = null;
	}
	if (hardwareSink) {
		await pactl(["set-default-sink", hardwareSink]);
	}
}

async function setMonoMix(enabled: boolean): Promise<boolean> {
	if (!enabled) {
		await unloadMonoMix();
		return true;
	}
	const target = await resolveTargetSink();
	if (!target || target === DEFAULT_SINK) return false;
	if (monoModuleId) {
		await pactl(["set-default-sink", MONO_SINK]);
		return true;
	}
	const loaded = await pactl([
		"load-module",
		"module-remap-sink",
		`sink_name=${MONO_SINK}`,
		`master=${target}`,
		"channels=1",
		"channel_map=mono",
		"remix=yes",
		'sink_properties=device.description="Brava Mono Front/Back"',
	]);
	const id = loaded?.trim() ?? "";
	if (!/^\d+$/.test(id)) return false;
	monoModuleId = id;
	await pactl(["set-default-sink", MONO_SINK]);
	return true;
}

export function registerAudioIpc(): void {
	if (process.platform !== "linux") {
		ipcMain.handle("audio:get", () => null);
		ipcMain.handle("audio:set-level", () => false);
		ipcMain.handle("audio:set-channels", () => false);
		ipcMain.handle("audio:set-mono-mix", () => false);
		ipcMain.handle("audio:set-muted", () => false);
		return;
	}
	app.on("before-quit", () => { void unloadMonoMix(); });
	ipcMain.handle("audio:get", async () => {
		const sink = await resolveTargetSink();
		const [volume, mute] = await Promise.all([pactl(["get-sink-volume", sink]), pactl(["get-sink-mute", sink])]);
		const level = volume ? parseVolume(volume) : null;
		const muted = mute ? parseMute(mute) : null;
		return level === null || muted === null ? null : { level, muted };
	});
	ipcMain.handle("audio:set-level", async (_event, level: number) => {
		if (!Number.isFinite(level)) return false;
		const sink = await resolveTargetSink();
		return (await pactl(["set-sink-volume", sink, `${Math.min(100, Math.max(0, Math.round(level)))}%`])) !== null;
	});
	ipcMain.handle("audio:set-channels", async (_event, channels: number[]) => {
		if (!Array.isArray(channels) || channels.length === 0 || channels.some((c) => !Number.isFinite(c))) return false;
		const sink = await resolveTargetSink();
		const args = channels.map((c) => `${Math.min(100, Math.max(0, Math.round(c)))}%`);
		return (await pactl(["set-sink-volume", sink, ...args])) !== null;
	});
	ipcMain.handle("audio:set-mono-mix", async (_event, enabled: boolean) => setMonoMix(!!enabled));
	ipcMain.handle("audio:set-muted", async (_event, muted: boolean) => {
		const sink = await resolveTargetSink();
		return (await pactl(["set-sink-mute", sink, muted ? "1" : "0"])) !== null;
	});
}
