import { app, BrowserWindow, components, ipcMain, safeStorage, session, screen } from "electron";
import { chmodSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, writeSync } from "fs";
import { join } from "path";
import { exec } from "child_process";
import {
	configureDisplayPreview,
	getDisplayPreviewGeometry,
	loadDisplayPreview,
} from "./displayPreviewMain";

import { startUpdater } from "./updaterMain";
import { registerAudioIpc } from "./audioMain";
import { startPhoneLink } from "./phoneLinkMain";
import { startGps } from "./gpsMain";
import { registerLastPositionIpc } from "./lastPositionMain";
import { registerWifiIpc } from "./wifiMain";
import { registerBluetoothIpc } from "./bluetoothMain";
import { registerExplorationIpc } from "./explorationMain";
import { registerPacmanIpc } from "./pacmanMain";
import { registerDrivesIpc } from "./drivesMain";
import { registerLocalMusicIpc } from "./localMusicMain";
import { registerLastMusicIpc } from "./lastMusicMain";
import { registerMusicDownloadIpc } from "./musicDownloadMain";
import { registerDownloaderSetupIpc } from "./downloaderSetupMain";
import { registerRemoteDestinationIpc } from "./remoteDestinationMain";
import { registerTripRouteIpc } from "./tripRouteMain";
import { registerOfflineMapsIpc } from "./offlineMapsMain";
import { registerSystemIpc } from "./systemMain";
import { registerVoiceIpc } from "./voiceMain";
import { registerProfilesBackupIpc } from "./profilesBackupMain";
import { registerScreenRecoveryIpc, watchScreen } from "./screenRecoveryMain";
import { onlyCopy } from "./singleInstance";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "net";

// Node tries each of a server's addresses for only 250 ms before moving on to the next. From the car, servers in Europe take
// longer than that to answer (Geofabrik: about 370 ms over home Wi-Fi, more on a phone hotspot), so every address was given up on
// just before it would have connected and downloads failed with ETIMEDOUT while curl worked. Wait longer for each.
setDefaultAutoSelectFamilyAttemptTimeout(2500);

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

if (require("electron-squirrel-startup")) app.quit();
// Leaves at once, before anything below touches the data folder.
if (!onlyCopy()) app.exit(0);

// ── Wayland + Touch flags ─────────────────────────────────────────────────────
// On the car computer the desktop logs in by itself, so the system keyring stays locked and asks for a password at every start.
// Chromium's own plain store avoids that; the Spotify token is then kept in a private (0600) file instead.
if (process.platform === "linux") app.commandLine.appendSwitch("password-store", "basic");
// Without this Chromium never uses the system voice on Linux, and says nothing about it: anything it was given to say was silence.
if (process.platform === "linux") app.commandLine.appendSwitch("enable-speech-dispatcher");
app.commandLine.appendSwitch("touch-events", "enabled");
app.commandLine.appendSwitch(
	"enable-features",
	"TouchpadOverscrollHistoryNavigation,TouchEventFeatureDetection",
);
app.commandLine.appendSwitch("enable-blink-features", "PointerEvent");
app.commandLine.appendSwitch("enable-accelerated-video-decode");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");

let mainWindow: BrowserWindow | null = null;
// A power cut can discard Chromium's pending localStorage writes.
ipcMain.on("service:checkpoint", (event, action: "read" | "save" | "clear", backup) => {
	try {
		if (event.sender !== mainWindow?.webContents) throw new Error("Unexpected sender");
		const dir = app.getPath("userData");
		const file = join(dir, "service-session.json");
		if (action === "read") {
			event.returnValue = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
			return;
		}
		if (action === "save") {
			const fd = openSync(file + ".tmp", "w", 0o600);
			try { writeFileSync(fd, JSON.stringify(backup)); fsyncSync(fd); }
			finally { closeSync(fd); }
			renameSync(file + ".tmp", file);
		} else if (action === "clear" && existsSync(file)) unlinkSync(file);
		if (process.platform !== "win32") {
			const fd = openSync(dir, "r");
			try { fsyncSync(fd); } finally { closeSync(fd); }
		}
		event.returnValue = true;
	} catch (error) {
		console.error("Service checkpoint failed", error);
		event.returnValue = false;
	}
});

function hasArg(name: string) {
	return process.argv.includes(name);
}

// ── Main window ───────────────────────────────────────────────────────────────
const createWindow = (): void => {
	const { width, height } = screen.getPrimaryDisplay().workAreaSize;
	const previewMode = hasArg("--preview");
	const preview = getDisplayPreviewGeometry();

	mainWindow = new BrowserWindow({
		width: previewMode ? preview.width : width,
		height: previewMode ? preview.height : height,
		useContentSize: previewMode,
		x: previewMode ? undefined : 0,
		y: previewMode ? undefined : 0,
		frame: previewMode,
		fullscreen: !previewMode,
		resizable: true,
		show: false,
		// What the window shows until the page is painted: the opening screen's own colour. It is white unless set.
		backgroundColor: "#0a0705",
		title: previewMode ? "Brava Infotainment Preview" : "Brava Infotainment",
		webPreferences: {
			zoomFactor: previewMode ? preview.zoomFactor : 1,
			preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
			nodeIntegration: true,
			contextIsolation: false,
			// Music must be able to start with no tap first (resuming after boot, or started from a phone).
			autoplayPolicy: "no-user-gesture-required",
		},
	});

	configureDisplayPreview(mainWindow, previewMode);

	mainWindow.show();
	// For testing the offline map with the network still up: every request to Mapbox fails, as it does with no signal.
	if (hasArg("--block-mapbox")) session.defaultSession.webRequest.onBeforeRequest({ urls: ["*://*.mapbox.com/*"] }, (_details, callback) => callback({ cancel: true }));
	session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
		callback({
			responseHeaders: {
				...details.responseHeaders,
				"Content-Security-Policy": [
					"default-src 'self';" +
						"script-src 'self' 'unsafe-eval' 'unsafe-inline' blob: https://sdk.scdn.co;" +
						"worker-src blob: 'self';" +
						"frame-src https://sdk.scdn.co;" +
						"media-src 'self' blob: data: https://*;" +
						"connect-src 'self' blob: https://*.mapbox.com https://*.tiles.mapbox.com https://* wss://*.spotify.com wss://*.scdn.co http://localhost:8002 bravamap:;" +
						"img-src 'self' data: blob: https://* bravamap:;" +
						"style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;" +
						"font-src 'self' data: https://fonts.gstatic.com;",
				],
			},
		});
	});

	const todArg = process.argv.find((a) => a.startsWith("--tod="));
	const tod = todArg ? todArg.split("=")[1] : null;

	const win = mainWindow;
	let shown = 0;
	/** Shows a page, trying again until it loads, unless another page has been asked for since or the page crashed (see watchScreen). */
	const show = (url: string) => {
		const mine = ++shown;
		win.loadURL(url).catch(() => setTimeout(() => {
			if (mine === shown && !win.isDestroyed() && !win.webContents.isCrashed()) show(url);
		}, 300));
	};
	const loadURL = () => {
		const params = new URLSearchParams();
		if (tod) params.set("tod", tod);
		if (previewMode) params.set("preview", "car-portrait");
		const query = params.toString();
		const url = query
			? `${MAIN_WINDOW_WEBPACK_ENTRY}?${query}`
			: MAIN_WINDOW_WEBPACK_ENTRY;
		show(url);
	};

	// The panel has no way to close a window or go back, so links in the page (the map's credits) lead nowhere. Only reloading works.
	win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	win.webContents.on("will-navigate", (event) => {
		const page = (url: string) => url.replace(/[?#].*$/, "");
		if (page(event.url) !== page(win.webContents.getURL())) event.preventDefault();
	});
	watchScreen(win, loadURL, show);
	loadURL();

	mainWindow.webContents.once("did-finish-load", () => {
		startGps(mainWindow!);
	});
};

// ── On-screen keyboard (GNOME/Wayland) ───────────────────────────────────────
// Requires GNOME Shell unsafe mode to be enabled. Run once in terminal:
//   gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
//     --method org.gnome.Shell.Eval "global.context.unsafe_mode = true"
ipcMain.on("osk-show", () => {
	exec(
		`gdbus call --session \
      --dest org.gnome.Shell \
      --object-path /org/gnome/Shell \
      --method org.gnome.Shell.Eval \
      "imports.ui.main.keyboard.show(0)"`,
		(err) => {
			if (err) console.warn("[OSK] show failed:", err.message);
		},
	);
});

ipcMain.on("osk-hide", () => {
	exec(
		`gdbus call --session \
      --dest org.gnome.Shell \
      --object-path /org/gnome/Shell \
      --method org.gnome.Shell.Eval \
      "imports.ui.main.keyboard.hide()"`,
		(err) => {
			if (err) console.warn("[OSK] hide failed:", err.message);
		},
	);
});

registerLastPositionIpc();
startUpdater(() => mainWindow);
registerAudioIpc();
startPhoneLink(() => mainWindow);
registerBluetoothIpc();
registerWifiIpc();
registerExplorationIpc();
registerPacmanIpc();
registerDrivesIpc();
registerLocalMusicIpc();
registerLastMusicIpc();
registerMusicDownloadIpc();
registerDownloaderSetupIpc();
registerRemoteDestinationIpc();
registerTripRouteIpc();
registerOfflineMapsIpc();
registerSystemIpc();
registerVoiceIpc(() => mainWindow);
registerProfilesBackupIpc();
registerScreenRecoveryIpc();

// ── App lifecycle (quit via renderer) ────────────────────────────────────────
ipcMain.on("app-quit", () => app.quit());

// ── Boot splash hand-over ─────────────────────────────────────────────────────
// The early boot splash (deploy/boot) stays up until the app's own opening screen, which looks the same, is on the display; it
// watches for this file.
ipcMain.on("splash-shown", () => {
	console.info(`[boot] opening screen painted ${Math.round(process.uptime() * 1000)} ms after the app started`);
	try {
		const dir = process.env.XDG_RUNTIME_DIR;
		if (dir) writeFileSync(join(dir, "brava-ready"), String(Date.now()));
	} catch { /* Not on the car computer. */ }
});

// On the car the boot animation itself (deploy/boot/loop) lies over the app until the map is ready. It is told here that it can go, and
// while it is up the app's own opening screen is not needed.
const runtimeFile = (name: string) => process.env.XDG_RUNTIME_DIR ? join(process.env.XDG_RUNTIME_DIR, name) : undefined;
ipcMain.on("splash-covered", (event) => {
	const up = runtimeFile("brava-loop-up");
	event.returnValue = !!up && existsSync(up);
});
ipcMain.on("splash-gone", (_event, why: unknown) => {
	try {
		const open = runtimeFile("brava-open");
		if (open) writeFileSync(open, "");
	} catch { /* It goes by itself after a while. */ }
	console.info(`[boot] opening screen fading (${why === "map" ? "map ready" : why === "fault" ? "fault" : "deadline"}) ${Math.round(process.uptime() * 1000)} ms after the app started`);
});

// ── Spotify refresh token ─────────────────────────────────────────────────────
// Kept in a file in the app's data folder, encrypted with the system keyring when there is one, so
// Spotify stays connected across restarts without signing in again.
// A profile with its own Spotify account has its own file; "" is the car's shared account.
const spotifyTokenFile = (account: unknown = "") => join(app.getPath("userData"), typeof account === "string" && /^[a-z0-9]{1,32}$/.test(account) ? `spotify-refresh-token-${account}` : "spotify-refresh-token");
ipcMain.handle("spotify-refresh-get", (_event, account?: string) => {
	try {
		const file = spotifyTokenFile(account);
		if (!existsSync(file)) return null;
		const raw = readFileSync(file);
		const encrypted = raw[0] === 1;
		const body = raw.subarray(1);
		return encrypted ? (safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(body) : null) : body.toString("utf8");
	} catch (error) {
		console.warn("[Spotify] could not read the saved token:", error);
		return null;
	}
});
ipcMain.handle("spotify-refresh-set", (_event, token: string | null, account?: string) => {
	try {
		const file = spotifyTokenFile(account);
		if (!token) {
			if (existsSync(file)) unlinkSync(file);
			return;
		}
		const encrypted = safeStorage.isEncryptionAvailable();
		const body = encrypted ? safeStorage.encryptString(token) : Buffer.from(token, "utf8");
		// Write a temp file, flush it to disk, then swap it in: the car can lose power at any moment, and a
		// half-written file would mean signing in again.
		const tmp = `${file}.tmp`;
		const fd = openSync(tmp, "w", 0o600);
		try {
			writeSync(fd, Buffer.concat([Buffer.from([encrypted ? 1 : 0]), body]));
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
		renameSync(tmp, file);
		try { chmodSync(file, 0o600); } catch { /* Not supported everywhere. */ }
	} catch (error) {
		console.warn("[Spotify] could not save the token:", error);
	}
});

// ── Spotify auth ──────────────────────────────────────────────────────────────
ipcMain.on("spotify-open-auth", (_event, authUrl: string) => {
	const authWindow = new BrowserWindow({
		width: 500,
		height: 750,
		title: "Connect Spotify",
		webPreferences: {
			nodeIntegration: false,
			contextIsolation: true,
			partition: "persist:spotify-auth",
		},
	});

	authWindow.setMenuBarVisibility(false);
	authWindow.webContents.setUserAgent(
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
			"AppleWebKit/537.36 (KHTML, like Gecko) " +
			"Chrome/122.0.0.0 Safari/537.36",
	);

	authWindow.loadURL(authUrl);
	authWindow.webContents.on("will-navigate", (_e, url) =>
		handleAuthRedirect(url, authWindow),
	);
	authWindow.webContents.on("will-redirect", (_e, url) =>
		handleAuthRedirect(url, authWindow),
	);
	authWindow.on("closed", () => {
		mainWindow?.webContents.send("spotify-auth-callback", {
			code: null,
			error: "window_closed",
		});
	});
});

function handleAuthRedirect(url: string, authWindow: BrowserWindow) {
	if (!url.startsWith("myapp://callback")) return;
	authWindow.webContents.stop();
	authWindow.close();
	try {
		const parsed = new URL(url);
		mainWindow?.webContents.send("spotify-auth-callback", {
			code: parsed.searchParams.get("code"),
			error: parsed.searchParams.get("error"),
		});
	} catch (e) {
		console.error("Failed to parse Spotify callback URL:", e);
		mainWindow?.webContents.send("spotify-auth-callback", {
			code: null,
			error: "parse_error",
		});
	}
}

// ── App lifecycle ─────────────────────────────────────────────────────────────
app.on("ready", async () => {
	// Widevine (castlabs Electron) must be registered before the Spotify Web Playback SDK can play.
	void components.whenReady().catch((e: unknown) => console.error("Widevine not ready:", e));
	await loadDisplayPreview();
	createWindow();
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
	if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
