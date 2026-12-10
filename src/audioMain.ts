import { execFile, spawn, type ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, ipcMain } from "electron";

/**
 * System output volume, channel balance/fader, mono-mix, and 3-band Tone EQ for the car's audio output.
 *
 * Uses `pactl` (PulseAudio / PipeWire `pipewire-pulse`) for sink routing and per-channel volume, and PipeWire's
 * built-in `libpipewire-module-filter-chain` (`bq_lowshelf` / `bq_peaking` / `bq_highshelf`) for real-time Bass,
 * Mid and Treble control with zero extra packages required.
 *
 * Signal flow when both EQ and Front/Back mono-mix are active:
 *   Apps (Spotify / TTS) → brava_eq_sink (3-band EQ) → brava_mono_mix (mono sum) → hardwareSink (L=Front, R=Rear)
 */
const DEFAULT_SINK = "@DEFAULT_SINK@";
const MONO_SINK = "brava_mono_mix";
const EQ_SINK = "brava_eq_sink";
const VIRTUAL_SINKS = new Set([MONO_SINK, EQ_SINK]);

interface EqBands {
	bass: number;
	mid: number;
	treble: number;
}

let monoModuleId: string | null = null;
let monoMaster: string | null = null;
let hardwareSink: string | null = null;

let eqProcess: ChildProcess | null = null;
let eqTarget: string | null = null;
let eqNodeId: string | null = null;
let currentEq: EqBands = { bass: 0, mid: 0, treble: 0 };

function execTool(cmd: string, args: string[], timeout = 3000): Promise<string | null> {
	return new Promise((resolve) => {
		// LC_ALL=C keeps output in a fixed English format that parsers expect.
		execFile(cmd, args, { timeout, env: { ...process.env, LC_ALL: "C" } }, (error, stdout) => resolve(error ? null : stdout));
	});
}

const pactl = (args: string[]) => execTool("pactl", args);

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
 * Picks the best real hardware sink (never our virtual `brava_mono_mix` or `brava_eq_sink`).
 * Prefers a connected Bluetooth audio sink or USB DAC over the NUC's built-in HDMI monitor speakers so that
 * loading virtual sinks at boot never strands audio on the monitor once Bluetooth connects.
 */
export function pickHardwareSink(sinks: string[], currentDefault: string, previous: string | null): string | null {
	const real = sinks.filter((name) => !VIRTUAL_SINKS.has(name));
	if (!real.length) return currentDefault && !VIRTUAL_SINKS.has(currentDefault) ? currentDefault : previous;
	const usb = real.find((name) => /alsa_output\.usb-/i.test(name));
	if (usb && (currentDefault === usb || !real.some((name) => /^bluez_/i.test(name)))) return usb;
	const bt = real.find((name) => /^bluez_(output|sink)\./i.test(name));
	if (bt) return bt;
	if (currentDefault && !VIRTUAL_SINKS.has(currentDefault) && real.includes(currentDefault)) return currentDefault;
	if (previous && real.includes(previous)) return previous;
	return real[0];
}

/** Resolves the real hardware sink name, never returning our virtual sinks. */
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

/** Moves active playback streams (except our own virtual loopback streams) onto `sink`. */
async function moveStreamsTo(sink: string): Promise<void> {
	const list = await pactl(["list", "short", "sink-inputs"]);
	if (!list) return;
	for (const line of list.split(/\r?\n/)) {
		const parts = line.trim().split(/\s+/);
		const id = parts[0];
		if (!id || !/^\d+$/.test(id)) continue;
		if (line.includes(MONO_SINK) || line.includes(EQ_SINK) || line.includes("module-remap-sink") || line.includes("pipewire")) continue;
		await pactl(["move-sink-input", id, sink]);
	}
}

/** What sink apps should play into right now: EQ sink (if active), else Mono sink (if active), else hardware sink. */
function activeEntrySink(hw: string): string {
	if (eqProcess && eqTarget) return EQ_SINK;
	if (monoModuleId && monoMaster) return MONO_SINK;
	return hw;
}

async function unloadMonoMix(restoreSink?: string): Promise<void> {
	if (monoModuleId) {
		await pactl(["unload-module", monoModuleId]);
		monoModuleId = null;
	}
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
	if (target && !VIRTUAL_SINKS.has(target) && !eqProcess) {
		await pactl(["set-default-sink", target]);
		await moveStreamsTo(target);
	}
}

// ── PipeWire 3-band EQ filter-chain ──────────────────────────────────────────

function isFlat(eq: EqBands): boolean {
	return eq.bass === 0 && eq.mid === 0 && eq.treble === 0;
}

/** Generates a standalone PipeWire filter-chain config for a 2-channel 3-band EQ targeting `targetSink`. */
function buildEqConfig(targetSink: string, eq: EqBands): string {
	return `context.properties = {
  log.level = 0
}
context.spa-libs = {
  audio.convert.* = audioconvert/libspa-audioconvert
  support.*       = support/libspa-support
}
context.modules = [
  { name = libpipewire-module-rt
    flags = [ ifexists nofail ]
  }
  { name = libpipewire-module-protocol-native }
  { name = libpipewire-module-client-node }
  { name = libpipewire-module-adapter }
  { name = libpipewire-module-filter-chain
    args = {
      node.description = "Brava Tone EQ"
      media.name       = "Brava Tone EQ"
      filter.graph = {
        nodes = [
          { type = builtin name = eq_bass_l   label = bq_lowshelf  control = { "Freq" = 120.0  "Q" = 0.7 "Gain" = ${eq.bass.toFixed(1)} } }
          { type = builtin name = eq_mid_l    label = bq_peaking   control = { "Freq" = 1000.0 "Q" = 1.0 "Gain" = ${eq.mid.toFixed(1)} } }
          { type = builtin name = eq_treble_l label = bq_highshelf control = { "Freq" = 6000.0 "Q" = 0.7 "Gain" = ${eq.treble.toFixed(1)} } }
          { type = builtin name = eq_bass_r   label = bq_lowshelf  control = { "Freq" = 120.0  "Q" = 0.7 "Gain" = ${eq.bass.toFixed(1)} } }
          { type = builtin name = eq_mid_r    label = bq_peaking   control = { "Freq" = 1000.0 "Q" = 1.0 "Gain" = ${eq.mid.toFixed(1)} } }
          { type = builtin name = eq_treble_r label = bq_highshelf control = { "Freq" = 6000.0 "Q" = 0.7 "Gain" = ${eq.treble.toFixed(1)} } }
        ]
        links = [
          { output = "eq_bass_l:Out"  input = "eq_mid_l:In" }
          { output = "eq_mid_l:Out"   input = "eq_treble_l:In" }
          { output = "eq_bass_r:Out"  input = "eq_mid_r:In" }
          { output = "eq_mid_r:Out"   input = "eq_treble_r:In" }
        ]
        inputs  = [ "eq_bass_l:In"   "eq_bass_r:In" ]
        outputs = [ "eq_treble_l:Out" "eq_treble_r:Out" ]
      }
      capture.props = {
        node.name        = "${EQ_SINK}"
        media.class      = Audio/Sink
        audio.channels   = 2
        audio.position   = [ FL FR ]
      }
      playback.props = {
        node.name        = "brava_eq_out"
        node.passive     = true
        target.object    = "${targetSink}"
        audio.channels   = 2
        audio.position   = [ FL FR ]
      }
    }
  }
]
`;
}

async function stopEq(restoreSink?: string): Promise<void> {
	if (eqProcess) {
		try { eqProcess.kill(); } catch { /* Already exited. */ }
		eqProcess = null;
	}
	eqTarget = null;
	eqNodeId = null;
	if (restoreSink && restoreSink !== EQ_SINK) {
		await pactl(["set-default-sink", restoreSink]);
		await moveStreamsTo(restoreSink);
	}
}

/** Finds the PipeWire object ID for our `brava_eq_sink` node so `pw-cli set-param` can update gains live. */
async function findEqNodeId(): Promise<string | null> {
	const raw = await execTool("pw-dump", ["Node"], 3000);
	if (!raw) return null;
	try {
		const nodes = JSON.parse(raw) as { id?: number; info?: { props?: { "node.name"?: string } } }[];
		const found = nodes.find((n) => n.info?.props?.["node.name"] === EQ_SINK);
		return found?.id != null ? String(found.id) : null;
	} catch {
		return null;
	}
}

async function pushEqParams(eq: EqBands): Promise<boolean> {
	if (!eqNodeId) eqNodeId = await findEqNodeId();
	if (!eqNodeId) return false;
	const params = [
		`"eq_bass_l:Gain" ${eq.bass.toFixed(1)}`,
		`"eq_bass_r:Gain" ${eq.bass.toFixed(1)}`,
		`"eq_mid_l:Gain" ${eq.mid.toFixed(1)}`,
		`"eq_mid_r:Gain" ${eq.mid.toFixed(1)}`,
		`"eq_treble_l:Gain" ${eq.treble.toFixed(1)}`,
		`"eq_treble_r:Gain" ${eq.treble.toFixed(1)}`,
	].join(" ");
	return (await execTool("pw-cli", ["set-param", eqNodeId, "Props", `{ params = [ ${params} ] }`])) !== null;
}

async function waitForSink(name: string, timeoutMs = 2000): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const out = await pactl(["list", "short", "sinks"]);
		if (out && parseSinkNames(out).includes(name)) return true;
		await new Promise((r) => setTimeout(r, 100));
	}
	return false;
}

async function applyEq(eq: EqBands): Promise<boolean> {
	currentEq = eq;
	const hw = hardwareSink || (await resolveTargetSink());
	const downstream = monoModuleId && monoMaster ? MONO_SINK : hw;
	if (isFlat(eq)) {
		await stopEq(downstream !== DEFAULT_SINK ? downstream : undefined);
		return true;
	}
	if (!downstream || downstream === DEFAULT_SINK) return false;

	// If EQ is already running on the right downstream sink, update gains live with zero glitch.
	if (eqProcess && eqTarget === downstream) {
		if (await pushEqParams(eq)) return true;
	}

	await stopEq();
	const confPath = join(tmpdir(), "brava-pipewire-eq.conf");
	try {
		writeFileSync(confPath, buildEqConfig(downstream, eq), "utf8");
	} catch {
		return false;
	}
	const child = spawn("pipewire", ["-c", confPath], { stdio: "ignore", env: { ...process.env, LC_ALL: "C" } });
	eqProcess = child;
	eqTarget = downstream;
	eqNodeId = null;
	child.on("exit", () => {
		if (eqProcess === child) {
			eqProcess = null;
			eqTarget = null;
			eqNodeId = null;
		}
	});
	child.on("error", () => {
		if (eqProcess === child) {
			eqProcess = null;
			eqTarget = null;
			eqNodeId = null;
		}
	});

	if (!(await waitForSink(EQ_SINK))) {
		await stopEq(downstream);
		return false;
	}
	eqNodeId = await findEqNodeId();
	await pactl(["set-default-sink", EQ_SINK]);
	await moveStreamsTo(EQ_SINK);
	return true;
}

async function setMonoMix(enabled: boolean): Promise<boolean> {
	const target = await resolveTargetSink();
	if (!enabled) {
		await unloadMonoMix(target !== DEFAULT_SINK ? target : undefined);
		if (!isFlat(currentEq)) await applyEq(currentEq);
		return true;
	}
	if (!target || target === DEFAULT_SINK) return false;
	const sinksOut = await pactl(["list", "short", "sinks"]);
	const monoExists = sinksOut ? parseSinkNames(sinksOut).includes(MONO_SINK) : false;
	if (monoModuleId && monoMaster === target && monoExists) {
		const entry = activeEntrySink(target);
		const currentDefault = (await pactl(["get-default-sink"]))?.trim();
		if (currentDefault !== entry) {
			await pactl(["set-default-sink", entry]);
			await moveStreamsTo(entry);
		}
		if (!isFlat(currentEq) && eqTarget !== MONO_SINK) await applyEq(currentEq);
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
	if (!isFlat(currentEq)) {
		await applyEq(currentEq);
	} else {
		await pactl(["set-default-sink", MONO_SINK]);
		await moveStreamsTo(MONO_SINK);
	}
	return true;
}

export function registerAudioIpc(): void {
	if (process.platform !== "linux") {
		ipcMain.handle("audio:get", () => null);
		ipcMain.handle("audio:set-level", () => false);
		ipcMain.handle("audio:set-channels", () => false);
		ipcMain.handle("audio:set-mono-mix", () => false);
		ipcMain.handle("audio:set-eq", () => false);
		ipcMain.handle("audio:set-muted", () => false);
		return;
	}
	app.on("before-quit", () => {
		void stopEq();
		void unloadMonoMix();
	});
	ipcMain.handle("audio:get", async () => {
		const sink = await resolveTargetSink();
		const [volume, mute] = await Promise.all([pactl(["get-sink-volume", sink]), pactl(["get-sink-mute", sink])]);
		const level = volume ? parseVolume(volume) : null;
		const muted = mute ? parseMute(mute) : null;
		return level === null || muted === null ? null : { level, muted };
	});
	ipcMain.handle("audio:set-level", async (_event, level: number) => {
		if (!Number.isFinite(level)) return false;
		const sink = hardwareSink || (await resolveTargetSink());
		return (await pactl(["set-sink-volume", sink, `${Math.min(100, Math.max(0, Math.round(level)))}%`])) !== null;
	});
	ipcMain.handle("audio:set-channels", async (_event, channels: number[]) => {
		if (!Array.isArray(channels) || channels.length === 0 || channels.some((c) => !Number.isFinite(c))) return false;
		// Fast path: use cached hardwareSink so slider/puck drags take a single ~5ms pactl call.
		const sink = hardwareSink || (await resolveTargetSink());
		const args = channels.map((c) => `${Math.min(100, Math.max(0, Math.round(c)))}%`);
		return (await pactl(["set-sink-volume", sink, ...args])) !== null;
	});
	ipcMain.handle("audio:set-mono-mix", async (_event, enabled: boolean) => setMonoMix(!!enabled));
	ipcMain.handle("audio:set-eq", async (_event, eq: Partial<EqBands>) => {
		const clamp = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(-12, Math.min(6, Math.round(v))) : 0);
		return applyEq({ bass: clamp(eq?.bass), mid: clamp(eq?.mid), treble: clamp(eq?.treble) });
	});
	ipcMain.handle("audio:set-muted", async (_event, muted: boolean) => {
		const sink = hardwareSink || (await resolveTargetSink());
		return (await pactl(["set-sink-mute", sink, muted ? "1" : "0"])) !== null;
	});
}
