import { app, ipcMain, type BrowserWindow } from "electron";
import { readFileSync } from "fs";
import { join } from "path";
import { writeDurable } from "./durableFile";
import { afterCrash } from "./lib/screenRecovery";
import { inTurn, readText } from "./savedFile";

/**
 * Brings the screen back when the page it is drawn in crashes (out of memory, say): the app itself keeps running then, so nothing
 * else would, and there is no way to do it from the panel. The trip under way and the route are saved as they go and carry on.
 */
const LOG_LINES = 200;
const RELOAD_DELAY_MS = 1000;
interface Entry { time: number; what: string; step?: string }

const logFile = () => join(app.getPath("userData"), "screen-crashes.log");
const readLog = async (): Promise<string[]> => (await readText(logFile()) ?? "").split("\n").filter(Boolean);
/** Adds a line to the log (one JSON object a line, the oldest dropped), which is also how a restart is remembered. */
const note = (entry: Entry): Promise<void> => inTurn(logFile(), async () => writeDurable(logFile(), `${[...await readLog(), JSON.stringify(entry)].slice(-LOG_LINES).join("\n")}\n`));

async function lastRestart(): Promise<number | null> {
	for (const line of (await readLog()).reverse()) {
		try { const entry = JSON.parse(line) as Entry; if (entry.step === "restart") return entry.time; } catch { /* A damaged line. */ }
	}
	return null;
}

/**
 * How this copy of the app can be started again. The kiosk starts the app whenever it exits, so a second start would only get in
 * its way. A copy that is a systemd service (as after an update on the desktop) cannot start its successor: the service would take
 * it down with it.
 */
export function restartWay(parent: string, group: string): "exit" | "relaunch" | null {
	if (parent.includes("brava-kiosk-app")) return "exit";
	return group.trim().endsWith(".service") ? null : "relaunch";
}
function howToRestart(): "exit" | "relaunch" | null {
	if (process.platform !== "linux") return "relaunch";
	try { return restartWay(readFileSync(`/proc/${process.ppid}/cmdline`, "utf8"), readFileSync("/proc/self/cgroup", "utf8")); } catch { return null; }
}

/** Drawn without any of the app's own code, since that is what keeps failing. */
const STOPPED_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><body style="margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:48px;background:#111;color:#fff;font:32px sans-serif;text-align:center"><p style="margin:0 48px">The screen keeps stopping. Your trips are saved.</p><button style="font:inherit;font-weight:700;min-height:140px;padding:0 64px;border:0;border-radius:24px;background:#2563eb;color:#fff" onclick="require('electron').ipcRenderer.send('screen:restart')">Restart screen</button></body>`)}`;

let quitting = false;

/** Watches the main window. `load` shows the app's own page again; `show` shows any other. */
export function watchScreen(win: BrowserWindow, load: () => void, show: (url: string) => void): void {
	let crashes: number[] = [];
	let stopped = false;
	const recover = async (reason: string) => {
		crashes = [...crashes, Date.now()].slice(-10);
		const time = crashes[crashes.length - 1];
		const way = howToRestart();
		let step = afterCrash(crashes, null);
		// Without a note of it the next copy could not tell it has just been restarted, and it might go round for ever.
		try {
			if (step === "restart" && (!way || afterCrash(crashes, await lastRestart()) === "stop")) step = "stop";
			await note({ time, what: reason, step });
		} catch (cause) {
			console.warn("Screen crash not noted:", cause);
			if (step === "restart") step = "stop";
		}
		console.error(`The screen stopped (${reason}): ${step}.`);
		if (quitting || win.isDestroyed()) return;
		if (step === "restart") {
			if (way === "relaunch") app.relaunch();
			app.exit(0);
		} else if (step === "stop") { stopped = true; show(STOPPED_PAGE); }
		else setTimeout(() => { if (!quitting && !win.isDestroyed()) load(); }, RELOAD_DELAY_MS);
	};
	win.webContents.on("render-process-gone", (_event, details) => {
		// If even the plain page cannot be shown, there is nothing left to try.
		if (quitting || stopped || details.reason === "clean-exit") return;
		void recover(`${details.reason}, code ${details.exitCode}`);
	});
	ipcMain.on("screen:restart", (event) => {
		if (win.isDestroyed() || event.sender !== win.webContents) return;
		stopped = false;
		crashes = [];
		load();
	});
}

export function registerScreenRecoveryIpc(): void {
	app.on("before-quit", () => { quitting = true; });
	// A fault the page caught itself (ScreenErrorBoundary.tsx).
	ipcMain.on("screen:fault", (_event, what: unknown) => {
		void note({ time: Date.now(), what: String(what).slice(0, 2000) }).catch((cause: unknown) => console.warn("Screen fault not noted:", cause));
	});
}
