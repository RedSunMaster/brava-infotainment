/** The Car tab's extras: saved places, stops on the way, walking back to the car and sharing the drive. */
import { element } from "./stats";
import type { Api } from "./api";

export interface Place { name: string; address: string; coords: [number, number] }
export const STOPS_KEY = "brava-stops";
const MAX_STOPS = 8;
const $ = (id: string) => document.getElementById(id) as HTMLElement;

/** Returns what loads the car's saved places as one-tap buttons. */
export function savedPlaces(api: Api, show: (place: Place) => void) {
	return async () => {
		try {
			const response = await api("/places");
			if (!response.ok) return;
			const places = ((await response.json()) as { value: { places: { label: string; name: string; lat: number; lng: number; marker: string }[] } | null }).value?.places ?? [];
			$("saved").replaceChildren(...places.map((place) => {
				const button = element("button", `${place.marker} ${place.label || place.name}`, "chip");
				button.type = "button";
				button.addEventListener("click", () => show({ name: place.label || place.name, address: place.label ? place.name : "Favourite", coords: [place.lng, place.lat] }));
				return button;
			}));
			$("saved").hidden = !places.length;
		} catch { /* Shown next time. */ }
	};
}

export function stopList() {
	let stops: Place[] = [];
	try { stops = (JSON.parse(localStorage.getItem(STOPS_KEY) ?? "[]") as Place[]).filter((p) => typeof p?.name === "string" && Array.isArray(p.coords)).slice(0, MAX_STOPS); } catch { /* Start empty. */ }
	const keep = (next: Place[]) => {
		stops = next;
		localStorage.setItem(STOPS_KEY, JSON.stringify(stops));
		$("stops").hidden = !stops.length;
		$("stop-list").replaceChildren(...stops.map((stop, index) => {
			const row = element("li"), remove = element("button", "Remove", "chip");
			remove.type = "button";
			remove.addEventListener("click", () => keep(stops.filter((_, i) => i !== index)));
			row.append(element("span", `${index + 1}. ${stop.name}`), remove);
			return row;
		}));
	};
	keep(stops);
	return {
		all: () => stops.map(({ name, coords: [lng, lat] }) => ({ name, lat, lng })),
		add: (place: Place) => { if (stops.length >= MAX_STOPS) return false; keep([...stops, place]); return true; },
		clear: () => keep([]),
	};
}

/** A walking route to the car, in whatever maps app the phone opens such links with. */
export const walkUrl = (car: { lat: number; lng: number }) => `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${car.lat},${car.lng}`;

export function liveShare(api: Api, say: (message: string) => void) {
	const button = $("share-drive") as HTMLButtonElement, stop = $("share-stop") as HTMLButtonElement;
	const show = (expires: number | null) => {
		stop.hidden = !expires;
		$("share-note").hidden = !expires;
		if (expires) $("share-note").textContent = `A live link is on until ${new Date(expires).toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" })}.`;
	};
	const check = async () => {
		const response = await api("/watch").catch((): null => null);
		if (response?.ok) show(((await response.json()) as { expires: number | null }).expires);
	};
	button.addEventListener("click", async () => {
		button.disabled = true;
		try {
			const response = await api("/watch", { method: "POST" });
			if (!response.ok) throw new Error();
			const { token, expires } = (await response.json()) as { token: string; expires: number };
			show(expires);
			// After the #, so the token is never sent to a server as part of the address.
			const url = `${location.origin}/#watch=${token}`;
			if (navigator.share) await navigator.share({ title: "Follow my drive", url }).catch((): void => undefined);
			else { await navigator.clipboard.writeText(url); say("Link copied."); }
		} catch { say("Could not make the link. Try again."); }
		button.disabled = false;
	});
	stop.addEventListener("click", async () => {
		const ok = await api("/watch", { method: "DELETE" }).then((r) => r.ok, () => false);
		if (ok) show(null);
		else say("Could not stop sharing. Try again.");
	});
	void check();
}
