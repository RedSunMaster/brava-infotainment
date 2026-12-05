/** What someone sees when they open a live link: where the car is and when it should arrive. Nothing else. */
import mapboxgl from "mapbox-gl";
import { MAP_STYLE } from "../src/lib/mapStyle";

export async function watchDrive(token: string) {
	const $ = (id: string) => document.getElementById(id) as HTMLElement;
	$("watch").hidden = false;
	let map: mapboxgl.Map | null = null, marker: mapboxgl.Marker | null = null;
	try {
		mapboxgl.accessToken = ((await (await fetch("/config")).json()) as { mapboxToken: string | null }).mapboxToken ?? "";
		if (mapboxgl.accessToken) map = new mapboxgl.Map({ container: "watch-map", style: MAP_STYLE, center: [172.63, -43.53], zoom: 11 });
	} catch { /* The words still work without a map. */ }
	let first = true, timer = 0;
	const check = async () => {
		try {
			const response = await fetch("/shared", { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
			if (response.status === 410 || response.status === 404) {
				marker?.remove();
				$("watch-title").textContent = "This link has ended";
				$("watch-detail").textContent = "";
				window.clearInterval(timer);
				return;
			}
			if (!response.ok) throw new Error();
			const { location, updated, trip } = (await response.json()) as { location: { lat: number; lng: number } | null; updated: number | null; trip: { destination: string; etaMs: number | null } | null };
			$("watch-title").textContent = trip?.etaMs ? `Arriving about ${new Date(trip.etaMs).toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" })}` : "Live position";
			const minutes = Math.round((Date.now() - (updated ?? 0)) / 60000);
			$("watch-detail").textContent = !location ? "Waiting for the car's position." : `${trip?.destination ? `To ${trip.destination}. ` : ""}${minutes < 2 ? "Position is current." : `Position is ${minutes} min old.`}`;
			if (location && map) {
				const at: [number, number] = [location.lng, location.lat];
				marker ??= new mapboxgl.Marker({ color: "#ffa032" }).setLngLat(at).addTo(map);
				marker.setLngLat(at);
				if (first) { map.jumpTo({ center: at, zoom: 14 }); first = false; } else map.easeTo({ center: at });
			}
		} catch { $("watch-detail").textContent = "Can't reach Brava. Check your internet."; }
	};
	timer = window.setInterval(() => void check(), 10000);
	void check();
}
