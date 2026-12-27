import { app, BrowserWindow, ipcMain } from "electron";
import { execFile, spawn } from "child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import { basename, dirname, join } from "path";
import { writeDurable } from "./durableFile";
import { carIsMoving } from "./gpsMain";

/** What the status bar shows about updates. */
export interface UpdateState {
	/**
	 * "idle" = up to date or not checked, "available" = a newer commit exists, "updating" = rebuilding, "failed" = the last update did not
	 * finish, "ready" = installed while the car was being driven, so it runs once the driver asks for the restart, or from the next start.
	 */
	phase: "idle" | "available" | "updating" | "failed" | "ready";
	/** True when this app can update itself (the packaged Linux app installed from a checkout), so the manual check is worth showing. */
	supported?: boolean;
	/**
	 * Whether an installed update waits for the driver to restart into it (it was started, or went on, while driving). Until there is one,
	 * whether it could: an app still in the folder older updaters built into cannot go on running once that folder is moved.
	 */
	waits?: boolean;
	/** Short commit ids and the newest commit's title, when an update is available. */
	current?: string;
	latest?: string;
	subject?: string;
}

const CHECK_EVERY_MS = 5 * 60_000;
const FIRST_CHECK_MS = 20_000;
const STARTED_AFTER_MS = 10_000;
const UNIT = "brava-updating";
const SCRIPT = "deploy/updater/update.sh";

const read = (path: string): string => { try { return readFileSync(path, "utf8"); } catch { return ""; } };

/** The updater script: the checkout's, or the copy kept with this build if a power cut during an update left that one empty. */
const findScript = (repo: string): string =>
	[join(repo, SCRIPT), join(dirname(process.execPath), "update.sh")].find(path => read(path).startsWith("#!")) ?? join(repo, SCRIPT);

/** The git checkout this packaged app was built from (…/out/builds/<build>/<binary>). */
function findRepo(): string | null {
	if (process.env.BRAVA_REPO && existsSync(join(process.env.BRAVA_REPO, SCRIPT))) return process.env.BRAVA_REPO;
	let dir = dirname(process.execPath);
	for (let i = 0; i < 5; i++) {
		if (existsSync(join(dir, ".git")) && existsSync(findScript(dir))) return dir;
		dir = dirname(dir);
	}
	return null;
}

/**
 * Lets the app update itself from git on the car's computer (Linux, installed from a checkout). It looks for a newer commit
 * every few minutes and tells the window; tapping the status bar icon rebuilds and restarts through the updater script,
 * which runs as its own systemd unit so it survives the app being stopped.
 */
export function startUpdater(getWindow: () => BrowserWindow | null): void {
	const repo = process.platform === "linux" && app.isPackaged ? findRepo() : null;
	const canWait = basename(dirname(process.execPath)) !== "brava-infotainment-linux-x64";
	let state: UpdateState = { phase: "idle", supported: !!repo, waits: canWait };

	const publish = (next: UpdateState) => {
		state = { waits: canWait, ...next, supported: !!repo };
		getWindow()?.webContents.send("update-state", state);
	};

	// A new build is on trial: unless it says it is up, the updater and the kiosk wrapper go back to the build before it. The status bar
	// asks for the state as soon as it is drawn, so the screen has come up; a build that then fails within seconds does not count.
	const build = dirname(process.execPath);
	// Looked at once: a build that turns up at this path later is not the one running.
	const onTrial = existsSync(join(build, "BUILT_COMMIT")) && !existsSync(join(build, "STARTED_OK"));
	let faults = 0;
	ipcMain.on("screen:fault", () => { faults++; });
	const confirmStarted = () => {
		if (!onTrial || existsSync(join(build, "STARTED_OK"))) return;
		const before = faults;
		setTimeout(() => {
			if (faults !== before || (getWindow()?.webContents.isCrashed() ?? true)) return;
			writeDurable(join(build, "STARTED_OK"), "").catch(error => console.error("[Updater] could not confirm this build:", error));
		}, STARTED_AFTER_MS);
	};
	ipcMain.handle("update:state", () => { confirmStarted(); return state; });
	if (!repo) return;

	const env = { ...process.env, BRAVA_REPO: repo };
	const builtCommit = () => read(join(repo, "out/brava-infotainment-linux-x64/BUILT_COMMIT")).trim();
	const failedCommit = () => read(join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "brava-update/failed")).trim();
	// Tells the script the car is being driven, so it leaves the running app alone and the driver picks the moment to restart.
	const hold = join(process.env.XDG_RUNTIME_DIR || "/tmp", "brava-update-hold");

	/** Looks for a newer commit; calls back with "available", "up-to-date" or "failed" (offline etc.). */
	const check = (done?: (result: "available" | "up-to-date" | "failed") => void) => {
		if (state.phase === "updating") return done?.("available");
		execFile("/bin/bash", [findScript(repo), "--check"], { cwd: repo, env, timeout: 60_000 }, (error, stdout) => {
			// An update can have been started while this was looking.
			if (state.phase === "updating") return done?.("available");
			if (error) return done?.("failed");
			const [current, latest, ...rest] = stdout.trim().split(" ");
			if (!latest) {
				if (state.phase !== "idle" && state.phase !== "ready") publish({ phase: "idle" });
				return done?.("up-to-date");
			}
			const phase = failedCommit().startsWith(latest) ? "failed" : "available";
			if (!(state.phase === phase && state.latest === latest)) publish({ phase, current, latest, subject: rest.join(" ") });
			done?.("available");
		});
	};

	// The manual "check now" button: answers once the check has finished.
	ipcMain.handle("update:check", () => new Promise<string>(resolve => check(resolve)));

	// Installs the update, or, once one is installed and waiting, restarts into it. Both work while driving.
	ipcMain.on("update:apply", (_event, driving?: boolean) => {
		if (state.phase === "updating") return;
		const before = state;
		const restart = before.phase === "ready";
		const installed = builtCommit();
		let waits = false;
		const holdRestart = () => {
			if (waits || restart || !canWait) return;
			try { writeFileSync(hold, ""); waits = true; } catch { /* The app then restarts as it would when parked. */ }
		};
		rmSync(hold, { force: true });
		if (driving) holdRestart();
		publish({ ...before, phase: "updating", waits });
		spawn("systemd-run", ["--user", "--quiet", "--collect", `--unit=${UNIT}`, `--setenv=BRAVA_REPO=${repo}`, "/bin/bash", findScript(repo), ...(restart ? ["--restart"] : [])], { cwd: repo, detached: true, stdio: "ignore" }).unref();
		// On success the script stops this app, so what needs watching is the car being driven off, and the unit ending while the app is still here.
		let slowed = false;
		const watch = setInterval(() => {
			if (carIsMoving() && !restart) {
				if (!waits) { holdRestart(); if (waits) publish({ ...state, waits }); }
				// Two of the computer's four threads stay free for the map.
				if (!slowed) execFile("systemctl", ["--user", "set-property", "--runtime", `${UNIT}.service`, "CPUQuota=200%"], () => undefined);
				slowed = true;
			}
			execFile("systemctl", ["--user", "is-active", UNIT], (_error, stdout) => {
				if (stdout.trim() === "active" || stdout.trim() === "activating") return;
				clearInterval(watch);
				rmSync(hold, { force: true });
				publish({ ...before, waits: canWait, phase: restart || builtCommit() !== installed ? "ready" : "failed" });
			});
		}, 5000);
	});

	setTimeout(() => check(), FIRST_CHECK_MS);
	setInterval(() => check(), CHECK_EVERY_MS);
}
