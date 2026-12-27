import { ipcRenderer } from "electron";

// With contextIsolation: false the preload shares the renderer context,
// so we can assign directly to window.
(window as any).electronSpotify = {
	openAuth: (url: string) => {
		ipcRenderer.send("spotify-open-auth", url);
	},
	onCallback: (
		cb: (payload: { code: string | null; error: string | null }) => void,
	) => {
		const handler = (
			_event: Electron.IpcRendererEvent,
			payload: { code: string | null; error: string | null },
		) => cb(payload);

		ipcRenderer.on("spotify-auth-callback", handler);

		return () => ipcRenderer.removeListener("spotify-auth-callback", handler);
	},
};

// ── Self-update (see updaterMain.ts) ─────────────────────────────────────────
(window as any).electronUpdate = {
	getState: () => ipcRenderer.invoke("update:state"),
	apply: (driving: boolean) => ipcRenderer.send("update:apply", driving),
	check: () => ipcRenderer.invoke("update:check"),
	onState: (cb: (state: unknown) => void) => {
		const handler = (_event: Electron.IpcRendererEvent, state: unknown) => cb(state);
		ipcRenderer.on("update-state", handler);
		return () => ipcRenderer.removeListener("update-state", handler);
	},
};

// ── On-screen keyboard (GNOME/Wayland) ───────────────────────────────────────
(window as any).electronOSK = {
	show: () => ipcRenderer.send("osk-show"),
	hide: () => ipcRenderer.send("osk-hide"),
};

// ── Master volume & sound position (system output; see audioMain.ts) ─────────
(window as any).electronAudio = process.platform !== "linux" ? null : {
	get: () => ipcRenderer.invoke("audio:get"),
	setLevel: (level: number) => ipcRenderer.invoke("audio:set-level", level),
	setChannels: (channels: number[]) => ipcRenderer.invoke("audio:set-channels", channels),
	setMonoMix: (enabled: boolean) => ipcRenderer.invoke("audio:set-mono-mix", enabled),
	setEq: (eq: { bass: number; mid: number; treble: number }) => ipcRenderer.invoke("audio:set-eq", eq),
	setMuted: (muted: boolean) => ipcRenderer.invoke("audio:set-muted", muted),
};

// ── Destinations sent from the phone (see remoteDestinationMain.ts) ──────────
(window as any).electronRemote = {
	getState: () => ipcRenderer.invoke("remote:state"),
	pair: () => ipcRenderer.invoke("remote:pair"),
	unpair: () => ipcRenderer.invoke("remote:unpair"),
	fetch: () => ipcRenderer.invoke("remote:fetch"),
	done: (id: string) => ipcRenderer.invoke("remote:done", id),
	kept: () => ipcRenderer.invoke("remote:kept"),
	keep: (destination: unknown) => ipcRenderer.invoke("remote:keep", destination),
	drop: (id: string) => ipcRenderer.invoke("remote:drop", id),
	sendStats: (body: string) => ipcRenderer.invoke("remote:send-stats", body),
	sendLocation: (body: string) => ipcRenderer.invoke("remote:send-location", body),
	sendFog: (body: string) => ipcRenderer.invoke("remote:send-fog", body),
	request: (method: string, path: string, body?: string) => ipcRenderer.invoke("remote:request", method, path, body),
};

// ── The trip and route being driven, kept through a power cut (see tripRouteMain.ts) ──
(window as any).electronTripRoute = {
	trip: () => ipcRenderer.sendSync("trip:read"),
	saveTrip: (text: string) => ipcRenderer.invoke("trip:save", text),
	read: () => ipcRenderer.invoke("trip-route:read"),
	save: (text: string) => ipcRenderer.invoke("trip-route:save", text),
	clear: () => ipcRenderer.invoke("trip-route:clear"),
};

// ── Phone link: notifications from the phone (see phoneLinkMain.ts) ──────────
(window as any).electronPhone = {
	getState: () => ipcRenderer.invoke("phone:state"),
	dismiss: (key: string) => ipcRenderer.send("phone:dismiss", key),
	markRead: (key: string) => ipcRenderer.send("phone:read", key),
	reply: (key: string, text: string) => ipcRenderer.send("phone:reply", key, text),
	onState: (cb: (state: unknown) => void) => {
		const handler = (_event: Electron.IpcRendererEvent, state: unknown) => cb(state);
		ipcRenderer.on("phone:state", handler);
		return () => ipcRenderer.removeListener("phone:state", handler);
	},
	onMessage: (cb: (message: unknown) => void) => {
		const handler = (_event: Electron.IpcRendererEvent, message: unknown) => cb(message);
		ipcRenderer.on("phone:message", handler);
		return () => ipcRenderer.removeListener("phone:message", handler);
	},
};
// Offline files are selected explicitly; the audio itself stays on disk.
(window as any).electronLocalMusic = {
 files: () => ipcRenderer.invoke("local-music:files"),
 playlist: () => ipcRenderer.invoke("local-music:playlist"),
 read: (path: string) => ipcRenderer.invoke("local-music:read", path),
 tags: (paths: string[]) => ipcRenderer.invoke("local-music:tags", paths),
 art: (path: string) => ipcRenderer.invoke("local-music:art", path),
 last: (profile: string) => ipcRenderer.invoke("last-music:get", profile),
 remember: (profile: string, music: unknown) => ipcRenderer.send("last-music:set", profile, music),
};
(window as any).electronDownloader = {
 status: () => ipcRenderer.invoke("downloader:status"),
 install: () => ipcRenderer.invoke("downloader:install"),
};
(window as any).electronOfflineMaps = {
	status: () => ipcRenderer.invoke("offline-maps:status"),
	install: (parts?: string[]) => ipcRenderer.invoke("offline-maps:install", parts),
	cancel: () => ipcRenderer.invoke("offline-maps:cancel"),
	remove: () => ipcRenderer.invoke("offline-maps:remove"),
	search: (query: string, position: [number, number]) => ipcRenderer.invoke("offline-maps:search", query, position),
	reverse: (coords: [number, number]) => ipcRenderer.invoke("offline-maps:reverse", coords),
};
(window as any).electronSystem = {
	health: () => ipcRenderer.invoke("system:health"),
	power: (action: "reboot" | "shutdown") => ipcRenderer.invoke("system:power", action),
};
(window as any).electronMusicDownload = {
 start: (name: string, tracks: unknown[], source?: unknown, updateId?: string) => ipcRenderer.invoke("music-download:start", name, tracks, source, updateId),
 storage: () => ipcRenderer.invoke("music-download:storage"),
 clear: () => ipcRenderer.invoke("music-download:clear"),
 status: () => ipcRenderer.invoke("music-download:status"),
 ack: (id: string) => ipcRenderer.invoke("music-download:ack", id),
 library: () => ipcRenderer.invoke("music-download:library"),
 folders: () => ipcRenderer.invoke("music-download:folders"),
 dismiss: (id: string) => ipcRenderer.invoke("music-download:dismiss", id),
 cancel: () => ipcRenderer.invoke("music-download:cancel"),
 remove: (id: string) => ipcRenderer.invoke("music-download:delete", id),
 quality: () => ipcRenderer.invoke("music-download:quality"),
 setQuality: (quality: "normal" | "low") => ipcRenderer.invoke("music-download:set-quality", quality),
};
// ── The natural voice (see voiceMain.ts) ─────────────────────────────────────
(window as any).electronVoice = {
	get: () => ipcRenderer.invoke("voice:get"),
	download: () => ipcRenderer.invoke("voice:download"),
	start: () => ipcRenderer.invoke("voice:start"),
	make: (text: string, voice: string) => ipcRenderer.invoke("voice:make", text, voice),
	onState: (cb: (state: unknown) => void) => {
		const handler = (_event: Electron.IpcRendererEvent, state: unknown) => cb(state);
		ipcRenderer.on("voice:state", handler);
		return () => ipcRenderer.removeListener("voice:state", handler);
	},
};
