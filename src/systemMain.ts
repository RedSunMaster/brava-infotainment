import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, stat, statfs } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { app, ipcMain } from "electron";

export interface SystemHealth {
	cpuTempC: number | null;
	memoryUsedBytes: number;
	memoryTotalBytes: number;
	uptimeSeconds: number;
	appVersion: string;
	platform: NodeJS.Platform;
	powerSupported: boolean;
	storage: {
		freeBytes: number | null;
		totalBytes: number | null;
		offlineMapsBytes: number;
		musicBytes: number;
	};
}

async function dirBytes(path: string): Promise<number> {
	if (!existsSync(path)) return 0;
	try {
		const info = await stat(path);
		if (!info.isDirectory()) return info.size;
		let total = 0;
		for (const name of await readdir(path)) {
			total += await dirBytes(join(path, name));
		}
		return total;
	} catch {
		return 0;
	}
}

/** Reads Intel/Linux thermal zones, preferring x86_pkg_temp / coretemp over ACPI chassis sensors. */
async function readCpuTempC(): Promise<number | null> {
	if (process.platform !== "linux") return null;
	const base = "/sys/class/thermal";
	try {
		const entries = (await readdir(base)).filter((name) => name.startsWith("thermal_zone"));
		let preferred: number | null = null;
		let fallback: number | null = null;
		for (const zone of entries) {
			try {
				const [typeRaw, tempRaw] = await Promise.all([
					readFile(join(base, zone, "type"), "utf8").catch(() => ""),
					readFile(join(base, zone, "temp"), "utf8"),
				]);
				const milli = Number(tempRaw.trim());
				if (!Number.isFinite(milli) || milli <= 0 || milli > 130_000) continue;
				const c = Math.round(milli / 1000);
				if (/x86_pkg_temp|coretemp|cpu/i.test(typeRaw)) {
					preferred = preferred === null ? c : Math.max(preferred, c);
				} else {
					fallback = fallback === null ? c : Math.max(fallback, c);
				}
			} catch {
				/* Skip unreadable sensor. */
			}
		}
		return preferred ?? fallback;
	} catch {
		return null;
	}
}

async function readSystemHealth(): Promise<SystemHealth> {
	const userData = app.getPath("userData");
	const [cpuTempC, disk, offlineMapsBytes, musicBytes] = await Promise.all([
		readCpuTempC(),
		statfs(userData).catch((): null => null),
		dirBytes(join(userData, "offline-maps")),
		dirBytes(join(userData, "music-downloads")).then(async (a) => a + (await dirBytes(join(userData, "offline-music")))),
	]);
	const memoryTotalBytes = os.totalmem();
	const memoryUsedBytes = Math.max(0, memoryTotalBytes - os.freemem());
	return {
		cpuTempC,
		memoryUsedBytes,
		memoryTotalBytes,
		uptimeSeconds: Math.round(os.uptime()),
		appVersion: app.getVersion(),
		platform: process.platform,
		powerSupported: process.platform === "linux",
		storage: {
			freeBytes: disk ? disk.bavail * disk.bsize : null,
			totalBytes: disk ? disk.blocks * disk.bsize : null,
			offlineMapsBytes,
			musicBytes,
		},
	};
}

function runPower(action: "reboot" | "shutdown"): Promise<{ ok: boolean; error?: string }> {
	if (process.platform !== "linux") {
		return Promise.resolve({ ok: false, error: "Power controls are only available on the Linux car computer." });
	}
	const arg = action === "reboot" ? "reboot" : "poweroff";
	return new Promise((resolve) => {
		execFile("systemctl", [arg], { timeout: 5000 }, (error) => {
			if (error) resolve({ ok: false, error: error.message });
			else resolve({ ok: true });
		});
	});
}

export function registerSystemIpc(): void {
	ipcMain.handle("system:health", () => readSystemHealth());
	ipcMain.handle("system:power", (_event, action: unknown) => {
		if (action !== "reboot" && action !== "shutdown") return { ok: false, error: "Unknown action." };
		return runPower(action);
	});
}
