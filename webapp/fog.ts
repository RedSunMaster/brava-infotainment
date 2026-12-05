import mapboxgl from "mapbox-gl";
import { Explorer, cellCenter } from "../src/lib/exploration";
import { FOG_LAYER_ID, FogLayer } from "../src/lib/fogLayer";

/** Names would show through the fog, so these are off while it is on. */
const LABELS = ["showPlaceLabels", "showRoadLabels", "showTransitLabels", "showPointOfInterestLabels", "showLandmarkIcons"];

async function unpack(data: string): Promise<unknown> {
	const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
	return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

/** The car's Fog of War on the phone's map, view only: the same layer the car draws, over the ground the car has explored. */
export function fogView(map: mapboxgl.Map, api: (path: string) => Promise<Response>, say: (message: string) => void, button: HTMLButtonElement) {
	const layer = new FogLayer();
	let on = false;
	let shown: number | null = null;
	let timer = 0;
	// Turning the fog on goes to the explored ground, which may be nowhere near what is on screen.
	let frame = false;

	const labels = (visible: boolean) => { for (const name of LABELS) map.setConfigProperty("basemap", name, visible); };
	const remove = () => {
		if (map.getLayer(FOG_LAYER_ID)) map.removeLayer(FOG_LAYER_ID);
		labels(true);
		// A removed layer is set up afresh next time.
		shown = null;
	};

	async function load() {
		try {
			const response = await api("/fog");
			if (!response.ok) throw new Error();
			const { fog, updated } = (await response.json()) as { fog: { data: string } | null; updated: number | null };
			if (!on) return;
			if (!fog) { remove(); say("No explored map from the car yet. It arrives within a minute or so of the car running."); return; }
			if (updated === shown) return;
			const cells = Explorer.fromJSON(await unpack(fog.data)).cells;
			if (!on) return;
			layer.setCells(cells);
			if (!map.getLayer(FOG_LAYER_ID)) map.addLayer(layer);
			labels(false);
			if (frame && cells.size) {
				const bounds = new mapboxgl.LngLatBounds();
				for (const key of cells) bounds.extend(cellCenter(key));
				map.fitBounds(bounds, { padding: 40, maxZoom: 14, pitch: 0 });
				frame = false;
			}
			shown = updated;
			say("");
		} catch {
			if (on) say("Could not load the explored map. Check your internet.");
		}
	}

	button.addEventListener("click", () => {
		on = !on;
		frame = on;
		button.setAttribute("aria-pressed", String(on));
		window.clearInterval(timer);
		if (on) {
			say("Loading the fog…");
			void load();
			timer = window.setInterval(() => void load(), 60000);
		} else {
			remove();
			say("");
		}
	});
	button.hidden = false;
}
