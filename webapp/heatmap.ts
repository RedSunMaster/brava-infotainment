import mapboxgl from "mapbox-gl";
import { Explorer } from "../src/lib/exploration";
import type { SharedTrip } from "./extras";
import { HEATMAP_KEY, applyHeatmapLayer, decodeRoads, heatLines, heatmapBounds, removeHeatmapLayer, roadNetwork, type HeatmapGeoJson } from "../src/lib/heatmapLayer";

async function unpack(data: string): Promise<unknown> {
	const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
	return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

function readStored(): boolean {
	try { return localStorage.getItem(HEATMAP_KEY) === "true"; } catch { return false; }
}

function writeStored(value: boolean): void {
	try { localStorage.setItem(HEATMAP_KEY, value ? "true" : "false"); } catch { /* Keep for this session. */ }
}

/**
 * The car's travel heat map on the phone's map, controlled from Settings (and mirrored by a quick chip on the map).
 * Uses the same compressed `/fog` sync payload as Fog of War, which carries the trip counts and the driven roads. A car
 * that has sent no roads or counts yet is filled in from the recent trip routes it shares (`/tracks`).
 */
export function heatmapView(
	map: mapboxgl.Map,
	api: (path: string) => Promise<Response>,
	say: (message: string) => void,
	mapButton: HTMLButtonElement,
	settingsButton: HTMLButtonElement,
) {
	let on = readStored();
	let shown: number | null = null;
	let lastData: HeatmapGeoJson | null = null;
	let timer = 0;
	let frame = false;

	const syncButtons = () => {
		mapButton.setAttribute("aria-pressed", String(on));
		settingsButton.setAttribute("aria-pressed", String(on));
		settingsButton.textContent = on ? "Travel heat map: On" : "Travel heat map: Off";
	};

	/** The shared trip routes; empty when sharing is off or they cannot be fetched. */
	async function sharedTrips(): Promise<SharedTrip[]> {
		try {
			const response = await api("/tracks");
			return response.ok ? ((await response.json()) as { value: { trips: SharedTrip[] } | null }).value?.trips ?? [] : [];
		} catch {
			return [];
		}
	}

	const remove = () => {
		removeHeatmapLayer(map);
		shown = null;
		lastData = null;
	};

	async function load(interactive: boolean) {
		try {
			const response = await api("/fog");
			if (!response.ok) throw new Error();
			const { fog, updated } = (await response.json()) as { fog: { data: string } | null; updated: number | null };
			if (!on) return;
			if (!fog) {
				remove();
				if (interactive) say("No travel data from the car yet. It arrives within a minute or so of the car running.");
				return;
			}
			if (updated === shown && lastData) {
				applyHeatmapLayer(map, lastData, true);
				return;
			}
			const saved = await unpack(fog.data);
			const explorer = Explorer.fromJSON(saved);
			let roads = decodeRoads((saved as { roads?: unknown }).roads);
			if (!on) return;
			if (!roads.length || !explorer.heat.size) {
				const trips = await sharedTrips();
				if (!explorer.heat.size) explorer.seedHeatFromTracks(trips);
				if (!roads.length) roads = roadNetwork(trips.map((trip) => trip.track));
			}
			if (!on) return;
			const data = heatLines(roads, explorer.heat);
			lastData = data;
			applyHeatmapLayer(map, data, true);
			if (frame) {
				const bounds = heatmapBounds(data);
				if (bounds) map.fitBounds([[bounds[0], bounds[1]], [bounds[2], bounds[3]]], { padding: 40, maxZoom: 14, pitch: 0 });
				frame = false;
			}
			shown = updated;
			if (interactive) say("");
		} catch {
			if (on && interactive) say("Could not load the travel heat map. Check your internet.");
		}
	}

	function setOn(next: boolean, interactive: boolean, shouldFrame: boolean) {
		on = next;
		frame = next && shouldFrame;
		writeStored(on);
		syncButtons();
		window.clearInterval(timer);
		if (on) {
			if (interactive) say("Loading heat map…");
			void load(interactive);
			timer = window.setInterval(() => void load(false), 60000);
		} else {
			remove();
			if (interactive) say("");
		}
	}

	map.on("style.load", () => {
		if (on && lastData) applyHeatmapLayer(map, lastData, true);
	});

	mapButton.addEventListener("click", () => setOn(!on, true, true));
	settingsButton.addEventListener("click", () => setOn(!on, false, false));

	syncButtons();
	mapButton.hidden = false;
	if (on) setOn(true, false, false);
}
