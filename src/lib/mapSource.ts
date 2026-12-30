/**
 * Which map is on screen: Mapbox's Standard style while Mapbox can be reached, the downloaded New Zealand map (offlineStyle.ts)
 * when it cannot, or always the downloaded one if Settings says so.
 *
 * The map's own style is a small one made here, with the map itself as its "basemap" import. Swapping that import changes the
 * map underneath while everything the app draws on top stays put, and the style never has to be fetched, so the map can start
 * with no signal (a Mapbox style address as the whole style would leave it blank).
 */
import type { Map as MapboxMap, StyleSpecification } from "mapbox-gl";
import { settingsWithoutStyle } from "./basemapSettings";
import { MAP_STYLE, applyTerrain } from "./mapStyle";
import { answers, internet } from "./internet";

/** "auto": the offline map only when Mapbox cannot be reached. "offline": always the offline map (when it is downloaded). */
export type MapSourceSetting = "auto" | "offline";
export const MAP_SOURCE_KEY = "brava-map-source";
/** Sent on the window when the map on screen changes, or the setting does. */
export const MAP_SOURCE_EVENT = "brava-map-source";

export function readMapSourceSetting(): MapSourceSetting {
	try { return localStorage.getItem(MAP_SOURCE_KEY) === "offline" ? "offline" : "auto"; } catch { return "auto"; }
}
export function writeMapSourceSetting(setting: MapSourceSetting): void {
	try { localStorage.setItem(MAP_SOURCE_KEY, setting); } catch { /* Storage blocked: the setting lasts until the app restarts. */ }
	window.dispatchEvent(new Event(MAP_SOURCE_EVENT));
}

let offlineShown = false;
/** Whether the downloaded map is on screen now (so Mapbox is out of reach, or Settings asked for it). */
export const offlineMapShown = (): boolean => offlineShown;

/**
 * What the map should show. The downloaded map only when it is there; with "auto" only while Mapbox cannot be reached. Coming
 * back online waits for Mapbox to answer twice in a row, so a patchy signal does not keep swapping the map.
 */
export function wantOffline(state: { setting: MapSourceSetting; ready: boolean; reachable: boolean | null; answers: number; current: boolean }): boolean {
	if (!state.ready) return false;
	if (state.setting === "offline") return true;
	if (state.reachable === null) return state.current;
	if (!state.reachable) return true;
	return state.current ? state.answers < 2 : false;
}

/** A failure Mapbox reports for a request that never reached it (no signal), as opposed to a style or data mistake. */
export function networkFailure(event: { error?: { status?: number; url?: string; message?: string } }): boolean {
	const error = event.error;
	if (!error) return false;
	const mapbox = !error.url || /mapbox\.com/.test(error.url);
	return mapbox && (error.status === 0 || error.status === undefined) && /fetch|network|load|abort/i.test(error.message ?? "");
}

type Config = Record<string, unknown>;
/**
 * The basemap import. Offline, the downloaded map's style is given whole. Standard is given by address, or whole once it has
 * been downloaded here (see standardStyle): Mapbox then has nothing to fetch, so the map is never left half loaded.
 */
const basemap = (offline: boolean, config: Config, data?: StyleSpecification) => offline
	? { id: "basemap", url: "", data, config }
	: data ? { id: "basemap", url: MAP_STYLE, data, config } : { id: "basemap", url: MAP_STYLE, config };

/** The map's own style: nothing but the basemap import, so it loads with no network. */
export function rootStyle(offline: boolean, config: Config, offlineData?: StyleSpecification): StyleSpecification {
	return { version: 8, imports: [basemap(offline, config, offlineData)], sources: {}, layers: [] } as unknown as StyleSpecification;
}

/** Whether the map file is downloaded. Asked synchronously: the map is made straight away and has to know which to start with. */
export function offlineMapReady(): boolean {
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const { ipcRenderer } = require("electron") as typeof import("electron");
		return ipcRenderer.sendSync("offline-maps:map-ready") === true;
	} catch { return false; }
}

/** The Standard style itself, downloaded before switching back to it, or null if it cannot be. */
export async function standardStyle(token = process.env.MAPBOX_TOKEN): Promise<StyleSpecification | null> {
	if (!token) return null;
	try {
		const response = await fetch(`https://api.mapbox.com/styles/v1/mapbox/standard?access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15_000) });
		return response.ok ? await response.json() as StyleSpecification : null;
	} catch { return null; }
}

/**
 * Whether an error is the basemap's style failing to load (no signal when the map started). Until another basemap is put in,
 * Mapbox refuses every layer the app adds, so this is acted on at once.
 */
export function basemapFailed(event: { style?: { scope?: string; _loaded?: boolean } }): boolean {
	return event.style?.scope === "basemap" && event.style._loaded === false;
}

export interface BasemapTileEvent { tile?: { tileID?: { canonical?: { z: number; x: number; y: number } } }; style?: { scope?: string }; sourceDataType?: string }

/**
 * Whether a "sourcedata" event says that a piece of Mapbox's own map lying under a point (x and y from 0 to 1 across the world, as Mapbox
 * has them) has arrived. Traffic, hills and clouds are not the map, and the tiles from far out have next to nothing on them up close.
 */
export function basemapTileUnder(event: BasemapTileEvent, point: { x: number; y: number }): boolean {
	const at = event.tile?.tileID?.canonical;
	if (!at || at.z < 11 || event.style?.scope !== "basemap" || event.sourceDataType === "error") return false;
	return Math.floor(point.x * 2 ** at.z) === at.x && Math.floor(point.y * 2 ** at.z) === at.y;
}

/**
 * Whether there is a map in the picture and not only its ground colour: many different colours along two lines across it. Only right in the
 * map's "render" event, since the picture is gone from the drawing buffer afterwards.
 */
export function mapDrawn(canvas: HTMLCanvasElement): boolean {
	const gl = canvas.getContext("webgl2");
	if (!gl || !canvas.width) return true;
	const row = new Uint8Array(canvas.width * 4);
	const before = gl.getParameter(gl.FRAMEBUFFER_BINDING);
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	const varied = [0.45, 0.65].every((up) => {
		gl.readPixels(0, Math.round(canvas.height * up), canvas.width, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
		const colours = new Set<number>();
		for (let i = 0; i < row.length && colours.size < 12; i += 4) colours.add(row[i] << 16 | row[i + 1] << 8 | row[i + 2]);
		return colours.size >= 12;
	});
	gl.bindFramebuffer(gl.FRAMEBUFFER, before);
	return varied;
}

/** Whether Mapbox answers at all (any answer counts: no signal is a failed request). */
export async function mapboxReachable(timeoutMs = 4000): Promise<boolean> {
	const reachable = await answers("https://api.mapbox.com/", timeoutMs);
	if (reachable) internet.reached(); else internet.suspect();
	return reachable;
}

const CHECK_EVERY_MS = 30_000;
/** This many failed Mapbox requests this close together mean it is worth checking whether the signal has gone. */
const FAILURES = 3, FAILURE_WINDOW_MS = 20_000;

/**
 * Keeps the right map on screen: checks whether Mapbox can be reached when its requests start failing, then every 30 seconds
 * while the offline map is showing, and when the setting changes.
 */
export class MapSourceSwitcher {
	private offline: boolean;
	private answers = 0;
	private failures: number[] = [];
	private checking = false;
	private timer: number;
	private disposed = false;
	private readonly stopListening: () => void;
	/** The Standard style's settings, kept while the offline map (which has only a few of them) is showing. */
	private standardConfig: Config;

	constructor(private readonly map: MapboxMap, startOffline: boolean, config: Config, private readonly offlineData: () => StyleSpecification, private readonly ready: () => boolean = offlineMapReady) {
		this.offline = startOffline;
		this.standardConfig = { ...config };
		offlineShown = startOffline;
		map.on("error", this.onError);
		window.addEventListener(MAP_SOURCE_EVENT, this.onSetting);
		window.addEventListener("online", this.onNetwork);
		window.addEventListener("offline", this.onNetwork);
		// Back online has already waited for a second answer (see internet.ts), so the map does not wait for another.
		this.stopListening = internet.subscribe(() => { void this.check(internet.online()); });
		this.timer = window.setInterval(() => { if (this.offline || readMapSourceSetting() === "offline" || !navigator.onLine) void this.check(); }, CHECK_EVERY_MS);
		// A map started offline (no network at all) still checks straight away whether Mapbox is there after all.
		if (startOffline) void this.check();
	}

	dispose(): void {
		this.disposed = true;
		this.map.off("error", this.onError);
		window.removeEventListener(MAP_SOURCE_EVENT, this.onSetting);
		window.removeEventListener("online", this.onNetwork);
		window.removeEventListener("offline", this.onNetwork);
		this.stopListening();
		window.clearInterval(this.timer);
	}

	private readonly onError = (event: { error?: { status?: number; url?: string; message?: string }; style?: { scope?: string; _loaded?: boolean } }) => {
		if (this.offline) return;
		// The style itself did not load: the map is stuck until a basemap that loads is in, so no time is spent checking first.
		if (basemapFailed(event) && this.ready()) { this.show(true); return; }
		if (!networkFailure(event)) return;
		const now = Date.now();
		this.failures = [...this.failures.filter(time => now - time < FAILURE_WINDOW_MS), now];
		// The style itself failing (the map would stay blank) is worth checking at once.
		if (this.failures.length >= FAILURES) { this.failures = []; void this.check(); }
	};
	private readonly onSetting = (event: Event) => { if (!(event instanceof CustomEvent)) void this.check(true); };
	private readonly onNetwork = () => { void this.check(); };

	/** Looks whether Mapbox answers and shows the map that should be showing. `asked`: the setting just changed, so act on one answer. */
	async check(asked = false): Promise<void> {
		if (this.checking || this.disposed) return;
		this.checking = true;
		try {
			const setting = readMapSourceSetting();
			const ready = this.ready();
			const reachable = setting === "offline" || !ready ? null : navigator.onLine === false || !internet.online() ? false : await mapboxReachable();
			if (this.disposed) return;
			this.answers = reachable ? this.answers + (asked ? 2 : 1) : 0;
			const next = wantOffline({ setting, ready, reachable: setting === "offline" ? null : reachable, answers: this.answers, current: this.offline });
			if (next === this.offline) return;
			if (next) { this.show(true); return; }
			// Back to Standard only once its style is here, so the map is never without a basemap that has loaded.
			const standard = await standardStyle();
			if (standard && !this.disposed && this.offline) this.show(false, standard);
		} finally { this.checking = false; }
	}

	private show(offline: boolean, standard?: StyleSpecification): void {
		const map = this.map;
		let current: Config = {};
		try { current = (map.getConfig("basemap") ?? {}) as Config; } catch { /* None yet: the import failed to load. */ }
		if (offline) this.standardConfig = { ...this.standardConfig, ...current };
		// Without the map style's own settings: it puts them on again if it is still on (see useMapStyle).
		const config = { ...this.standardConfig, ...current, ...settingsWithoutStyle(map) };
		try {
			const data = offline ? this.offlineData() : standard;
			map.removeImport("basemap");
			// Mapbox keeps to the font address of the first map it had. Asked for the other map's fonts there, every tile with a name in it fails.
			if (data?.glyphs) map.setGlyphsUrl(data.glyphs);
			// It also still counts the icons as loaded, and would draw the first tiles without their arrows and road numbers instead of waiting.
			(map as unknown as { style?: { imageManager?: { setLoaded?: (loaded: boolean, scope: string) => void } } }).style?.imageManager?.setLoaded?.(false, "basemap");
			map.addImport(basemap(offline, config, data) as Parameters<MapboxMap["addImport"]>[0]);
		} catch (error) { console.error("Could not switch the map:", error); return; }
		this.offline = offline;
		this.answers = 0;
		this.failures = [];
		offlineShown = offline;
		// Hills come from Mapbox: none offline, back once Mapbox is.
		const hills = () => { try { if (offline) map.setTerrain(null); else applyTerrain(map); } catch { /* Still loading, or gone. */ } };
		if (offline) hills();
		// A moment later: the new basemap finishes loading first (within this turn of the event loop), and Mapbox takes no hills before that.
		window.setTimeout(() => {
			if (!offline && !this.offline && !this.disposed) hills();
			window.dispatchEvent(new CustomEvent(MAP_SOURCE_EVENT, { detail: { offline } }));
		}, 0);
	}
}
