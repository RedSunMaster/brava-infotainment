import { useEffect } from "react";
import mapboxgl from "mapbox-gl";
import type { TripStop } from "../lib/tripStops";
import { REACHED_COLOUR, STOP_COLOUR, stopPinElement } from "../lib/stopPins";

/** A numbered pin on every stop still to come, and a tick on the one just reached. */
export function useStopPins(mapRef: React.RefObject<mapboxgl.Map | null>, loaded: boolean, stops: TripStop[], reached: TripStop | null) {
	useEffect(() => {
		const map = mapRef.current;
		if (!map || !loaded) return;
		const pin = (stop: TripStop, label: string, colour: string, large: boolean, name: string) => {
			const marker = new mapboxgl.Marker({ element: stopPinElement(label, colour, large), anchor: "bottom" }).setLngLat(stop.building ?? stop.coords).addTo(map);
			marker.getElement().setAttribute("aria-label", name);
			return marker;
		};
		const markers = stops.map((stop, index) => pin(stop, String(index + 1), STOP_COLOUR, index === 0, `Stop ${index + 1}: ${stop.name}`));
		if (reached) markers.push(pin(reached, "✓", REACHED_COLOUR, true, `Reached: ${reached.name}`));
		return () => markers.forEach(marker => marker.remove());
	}, [mapRef, loaded, stops, reached]);
}
