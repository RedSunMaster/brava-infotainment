import { execFile, spawn, type ChildProcess } from "node:child_process";
import { app, ipcMain } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	MAC_PATTERN,
	parseController,
	parseDeviceInfo,
	parseDeviceList,
	type BluetoothAction,
	type BluetoothResult,
	type BluetoothState,
} from "./lib/bluetooth";

/**
 * Bluetooth pairing and connecting through `bluetoothctl` (BlueZ), the same way audioMain uses `pactl`.
 * A connected speaker or headset becomes an audio output by itself through PipeWire/PulseAudio.
 * Only pairings that need no PIN are supported (most speakers and headsets): there is no interactive agent here.
 */
const SCAN_SECONDS = 25;
const MAX_DEVICES = 40;

function ctl(args: string[], timeoutMs = 5000): Promise<{ ok: boolean; out: string }> {
	return new Promise((resolve) => {
		// LC_ALL=C keeps the output in the fixed English format the parsers expect.
		execFile("bluetoothctl", args, { timeout: timeoutMs, env: { ...process.env, LC_ALL: "C" } }, (error, stdout, stderr) =>
			resolve({ ok: !error, out: `${stdout}${stderr ?? ""}` }),
		);
	});
}

const lastLine = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";

let scan: ChildProcess | null = null;
const rememberedFile = () => join(app.getPath("userData"), "last-bluetooth-speaker");
const powerFile = () => join(app.getPath("userData"), "bluetooth-power");
function remember(mac: string) { try { writeFileSync(rememberedFile(), mac, { mode: 0o600 }); } catch { /* Connection still works without persistence. */ } }
function saved(path: string): string { try { return readFileSync(path, "utf8").trim(); } catch { return ""; } }
function remembered(): string | null { const mac = saved(rememberedFile()); return MAC_PATTERN.test(mac) ? mac.toUpperCase() : null; }
function isAudio(icon: string | null, info: string): boolean {
	return /audio|headset|headphone/i.test(icon ?? "") || /audio sink|0000110b-0000-1000-8000-00805f9b34fb/i.test(info);
}
let reconnecting: Promise<void> | null = null;
let manualActions = 0;
function reconnectSpeaker(): Promise<void> {
	if (reconnecting || scan || manualActions) return reconnecting ?? Promise.resolve();
	reconnecting = reconnectSpeakerNow().finally(() => { reconnecting = null; });
	return reconnecting;
}
async function reconnectSpeakerNow() {
	try {
		if (saved(powerFile()) === "off") return;
		const show = parseController((await ctl(["show"])).out);
		if (!show || manualActions) return;
		if (!show.powered && !(await ctl(["power", "on"])).ok) return;
		if (manualActions || scan) return;
		let mac = remembered();
		if (!mac && saved(rememberedFile()) !== "disabled") {
			const found = parseDeviceList((await ctl(["devices", "Paired"])).out).slice(0, MAX_DEVICES);
			const audio = (await Promise.all(found.map(async device => {
				const raw = (await ctl(["info", device.mac])).out;
				const info = parseDeviceInfo(device.mac, device.name, raw);
				return info.paired && info.trusted && isAudio(info.icon, raw) ? info : null;
			}))).filter((device): device is NonNullable<typeof device> => device !== null);
			const selected = audio.find(device => device.connected) ?? (audio.length === 1 ? audio[0] : null);
			if (manualActions || scan || !selected) return;
			mac = selected.mac;
			remember(mac);
		}
		if (!mac || manualActions || scan) return;
		const info = parseDeviceInfo(mac, "", (await ctl(["info", mac])).out);
		if (!manualActions && !scan && info.paired && !info.connected && remembered() === mac) await ctl(["connect", mac], 20000);
	} catch { /* Retry on the next interval when BlueZ or the adapter is ready. */ }
}
async function rememberAudio(mac: string) {
	const raw = (await ctl(["info", mac])).out;
	const info = parseDeviceInfo(mac, "", raw);
	if (info.paired && isAudio(info.icon, raw)) { await ctl(["trust", mac]); remember(mac); }
}
async function stopRemembering(mac: string) {
	const selected = remembered();
	if (selected === mac) { remember("disabled"); return; }
	if (selected || saved(rememberedFile()) === "disabled") return;
	const raw = (await ctl(["info", mac])).out;
	if (isAudio(parseDeviceInfo(mac, "", raw).icon, raw)) remember("disabled");
}

function stopScan() {
	if (scan) { scan.kill(); scan = null; }
}
function startScan() {
	if (scan) return;
	// bluetoothctl keeps discovery on only while it runs, and --timeout ends it by itself.
	const child = spawn("bluetoothctl", ["--timeout", String(SCAN_SECONDS), "scan", "on"], { stdio: "ignore", env: { ...process.env, LC_ALL: "C" } });
	scan = child;
	const done = () => { if (scan === child) scan = null; };
	child.on("exit", done);
	child.on("error", done);
}

async function readState(): Promise<BluetoothState> {
	const show = await ctl(["show"]);
	const controller = show.ok ? parseController(show.out) : null;
	if (!controller) {
		return { available: false, powered: false, discovering: false, devices: [], error: show.ok ? "No Bluetooth adapter found." : "bluetoothctl is not available (is BlueZ installed and running?)." };
	}
	const list = (await ctl(["devices"])).out;
	const found = parseDeviceList(list).slice(0, MAX_DEVICES);
	const devices = await Promise.all(found.map(async ({ mac, name }) => parseDeviceInfo(mac, name, (await ctl(["info", mac])).out)));
	return { available: true, powered: controller.powered, discovering: controller.discovering || scan !== null, devices, error: null };
}

async function runAction(mac: string, action: BluetoothAction): Promise<BluetoothResult> {
	if (!MAC_PATTERN.test(mac)) return { ok: false, message: "Not a Bluetooth address." };
	switch (action) {
		case "pair": {
			// Pairing and discovery do not mix well on some adapters.
			stopScan();
			// BlueZ leaves the adapter non-pairable after a boot, and a pairing made then is not bonded: it works until the
			// next restart, when the link key is gone and the speaker never reconnects.
			await ctl(["pairable", "on"]);
			const paired = await ctl(["pair", mac], 40000);
			if (!paired.ok && !/AlreadyExists|already/i.test(paired.out)) {
				return { ok: false, message: /Authentication|PIN|passkey/i.test(paired.out) ? "This device needs a PIN, which is not supported here." : lastLine(paired.out) || "Pairing failed." };
			}
			// Trusted devices reconnect by themselves next time they are switched on.
			await ctl(["trust", mac]);
			const connected = await ctl(["connect", mac], 20000);
			if (connected.ok) await rememberAudio(mac);
			return connected.ok ? { ok: true, message: "Paired and connected." } : { ok: true, message: "Paired, but it did not connect. Switch it on and tap Connect." };
		}
		case "connect": {
			stopScan();
			const r = await ctl(["connect", mac], 20000);
			if (r.ok) await rememberAudio(mac);
			return r.ok ? { ok: true, message: "Connected." } : { ok: false, message: lastLine(r.out) || "Could not connect." };
		}
		case "disconnect": {
			await stopRemembering(mac);
			const r = await ctl(["disconnect", mac]);
			return r.ok ? { ok: true, message: "Disconnected." } : { ok: false, message: lastLine(r.out) || "Could not disconnect." };
		}
		case "forget": {
			await stopRemembering(mac);
			const r = await ctl(["remove", mac]);
			return r.ok ? { ok: true, message: "Removed." } : { ok: false, message: lastLine(r.out) || "Could not remove." };
		}
	}
}

export function registerBluetoothIpc(): void {
	if (process.platform !== "linux") {
		const none: BluetoothState = { available: false, powered: false, discovering: false, devices: [], error: "Bluetooth controls are only available on the car computer." };
		ipcMain.handle("bt:state", () => none);
		ipcMain.handle("bt:power", () => false);
		ipcMain.handle("bt:scan", () => false);
		ipcMain.handle("bt:action", () => ({ ok: false, message: none.error } as BluetoothResult));
		return;
	}
	const timer = setInterval(() => void reconnectSpeaker(), 10000);
	const initial = setTimeout(() => void reconnectSpeaker(), 5000);
	app.on("before-quit", () => { clearInterval(timer); clearTimeout(initial); });
	ipcMain.handle("bt:state", () => readState());
	ipcMain.handle("bt:power", async (_event, on: boolean) => {
		manualActions++;
		try {
			if (!on) stopScan();
			if (reconnecting) await reconnecting;
			const ok = (await ctl(["power", on ? "on" : "off"])).ok;
			if (ok) try { writeFileSync(powerFile(), on ? "on" : "off", { mode: 0o600 }); } catch { /* Power still changed. */ }
			return ok;
		} finally { manualActions--; if (on) void reconnectSpeaker(); }
	});
	ipcMain.handle("bt:scan", async (_event, on: boolean) => {
		if (!on) { stopScan(); return true; }
		// Scanning needs the adapter on.
		await ctl(["power", "on"]);
		startScan();
		return true;
	});
	ipcMain.handle("bt:action", async (_event, mac: string, action: BluetoothAction) => {
		manualActions++;
		try { if (reconnecting) await reconnecting; return await runAction(String(mac).toUpperCase(), action); }
		finally { manualActions--; }
	});
	app.on("before-quit", stopScan);
}
