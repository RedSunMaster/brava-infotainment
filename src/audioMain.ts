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
let monoMaster: string | null = null;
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

/** Parses `pactl list short sinks` into sink names. */
export function parseSinkNames(output: string): string[] {
	return output
		.split(/\r?\n/)
		.map((line) => line.trim().split(/\s+/)[1])
		.filter((name): name is string => Boolean(name));
}

/**
 * Picks the best real hardware sink (never our virtual `brava_mono_mix`).
 * Prefers a connected Bluetooth audio sink or USB DAC over the NUC's built-in HDMI monitor speakers so that
 * loading `brava_mono_mix` at boot never strands audio on the monitor once Bluetooth connects.
 */
export function pickHardwareSink(sinks: string[], currentDefault: string, previous: string | null): string | null {
	const real = sinks.filter((name) => name !== MONO_SINK);
	if (!real.length) return currentDefault && currentDefault !== MONO_SINK ? currentDefault : previous;
	const usb = real.find((name) => /alsa_output\.usb-/i.test(name));
	if (usb && (currentDefault === usb || !real.some((name) => /^bluez_/i.test(name)))) return usb;
	const bt = real.find((name) => /^bluez_(output|sink)\./i.test(name));
	if (bt) return bt;
	if (currentDefault && currentDefault !== MONO_SINK && real.includes(currentDefault)) return currentDefault;
	if (previous && real.includes(previous)) return previous;
	return real[0];
}

/** Resolves the real hardware sink name, never returning our own mono-mix virtual sink. */
async function resolveTargetSink(): Promise<string> {
	const [sinksOut, defaultOut] = await Promise.all([pactl(["list", "short", "sinks"]), pactl(["get-default-sink"])]);
	const sinks = sinksOut ? parseSinkNames(sinksOut) : [];
	const current = defaultOut?.trim() ?? "";
	const chosen = pickHardwareSink(sinks, current, hardwareSink);
	if (chosen) {
		hardwareSink = chosen;
		return chosen;
	}
	return hardwareSink || DEFAULT_SINK;
}

/** Moves active playback streams (except our remap loopback itself) onto `sink`. */
async function moveStreamsTo(sink: string): Promise<void> {
	const list = await pactl(["list", "short", "sink-inputs"]);
	if (!list) return;
	for (const line of list.split(/\r?\n/)) {
		const parts = line.trim().split(/\s+/);
		const id = parts[0];
		if (!id || !/^\d+$/.test(id)) continue;
		// Never move a remap-sink's own internal loopback stream onto itself.
		if (line.includes(MONO_SINK) || line.includes("module-remap-sink")) continue;
		await pactl(["move-sink-input", id, sink]);
	}
}

async function unloadMonoMix(restoreSink?: string): Promise<void> {
	if (monoModuleId) {
		await pactl(["unload-module", monoModuleId]);
		monoModuleId = null;
	}
	// Also clean up any orphaned `brava_mono_mix` module left from an earlier crash/restart.
	const modules = await pactl(["list", "short", "modules"]);
	if (modules) {
		for (const line of modules.split(/\r?\n/)) {
			if (!line.includes(`sink_name=${MONO_SINK}`)) continue;
			const id = line.trim().split(/\s+/)[0];
			if (id && /^\d+$/.test(id)) await pactl(["unload-module", id]);
		}
	}
	monoMaster = null;
	const target = restoreSink || hardwareSink;
	if (target && target !== MONO_SINK) {
		await pactl(["set-default-sink", target]);
		await moveStreamsTo(target);
	}
}

async function setMonoMix(enabled: boolean): Promise<boolean> {
	const target = await resolveTargetSink();
	if (!enabled) {
		await unloadMonoMix(target !== DEFAULT_SINK ? target : undefined);
		return true;
	}
	if (!target || target === DEFAULT_SINK) return false;
	const sinksOut = await pactl(["list", "short", "sinks"]);
	const monoExists = sinksOut ? parseSinkNames(sinksOut).includes(MONO_SINK) : false;
	if (monoModuleId && monoMaster === target && monoExists) {
		const currentDefault = (await pactl(["get-default-sink"]))?.trim();
		if (currentDefault !== MONO_SINK) {
			await pactl(["set-default-sink", MONO_SINK]);
			await moveStreamsTo(MONO_SINK);
		}
		return true;
	}
	// Master sink changed (e.g. Bluetooth speaker just connected after boot): rebuild mono-mix on the new master.
	await unloadMonoMix();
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
	monoMaster = target;
	await pactl(["set-default-sink", MONO_SINK]);
	await moveStreamsTo(MONO_SINK);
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
