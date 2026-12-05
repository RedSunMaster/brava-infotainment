import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import "./styles.css";
import "./manifest.webmanifest";
import "./icon.svg";
import { DEV_ORIGIN } from "../src/constants";
import { ambientAppearance } from "../src/lib/ambientTheme";
import { resolveLocation, searchLocations, type Coordinates, type LocationResult } from "../src/lib/locationSearch";
import { MAP_STYLE, applyMapAppearance, applyTerrain } from "../src/lib/mapStyle";
import { element, renderStats } from "./stats";
import { shuttleLayer, type CarPosition } from "./shuttle";
import { fogView } from "./fog";

const KEY = "brava-pairing-code";
let token = "";
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const manifest = element("link");
manifest.rel = "manifest";
manifest.href = "/manifest.webmanifest";
document.head.append(manifest);

let code = localStorage.getItem(KEY) ?? "";
let position: Coordinates = DEV_ORIGIN;
let chosen: { name: string; coords: Coordinates } | null = null;
let searching: AbortController | null = null;
let sentId: string | null = null;

const api = (path: string, init: RequestInit = {}) =>
	fetch(path, { ...init, headers: { authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(10000) });

function say(message: string) {
	const status = $("status");
	status.textContent = message;
	status.hidden = !message;
}

function startMap() {
	const appearance = ambientAppearance(new Date(), position, null);
	document.documentElement.dataset.mode = appearance.mode;
	mapboxgl.accessToken = token;
	// The same basemap, terrain and time-of-day lighting as the car.
	const map = new mapboxgl.Map({ container: "map", style: MAP_STYLE, config: { basemap: { lightPreset: appearance.period, showPointOfInterestLabels: true, show3dObjects: true, showLandmarkIcons: true } }, center: position, zoom: 11 });
	map.on("style.load", () => { applyTerrain(map); applyMapAppearance(map, appearance.period, null); });
	// You are the usual blue dot; the car is the shuttle.
	const locate = new mapboxgl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showUserHeading: true });
	map.addControl(locate, "bottom-right");
	locate.on("geolocate", (event) => { const { longitude, latitude } = (event as unknown as GeolocationPosition).coords; position = [longitude, latitude]; });
	map.once("load", () => locate.trigger());
	const marker = new mapboxgl.Marker();
	followCar(map);
	map.once("load", () => fogView(map, api, say, $<HTMLButtonElement>("fog")));

	const choose = (name: string, coords: Coordinates) => {
		chosen = { name, coords };
		marker.setLngLat(coords).addTo(map);
		map.flyTo({ center: coords, zoom: 15 });
		$("chosen-name").textContent = name;
		$("chosen").hidden = false;
		$("results").hidden = true;
		say("");
	};

	async function pick(item: LocationResult) {
		try {
			const found = await resolveLocation(item, token, AbortSignal.timeout(10000));
			choose(item.name, found.coords);
		} catch (error) {
			say(error instanceof Error ? error.message : "Could not find that place.");
		}
	}

	$("search").addEventListener("submit", async (event) => {
		event.preventDefault();
		const query = $<HTMLInputElement>("query").value.trim();
		if (!query) return;
		searching?.abort();
		const request = (searching = new AbortController());
		$<HTMLInputElement>("query").blur();
		say("Searching…");
		try {
			const { results, warning } = await searchLocations(query, position, token, request.signal);
			if (request !== searching) return;
			say(results.length ? warning ?? "" : "No places found.");
			$("results").replaceChildren(...results.map((item) => {
				const row = element("li"), button = element("button", item.name);
				button.append(element("small", item.address));
				button.addEventListener("click", () => void pick(item));
				row.append(button);
				return row;
			}));
			$("results").hidden = !results.length;
		} catch (error) {
			if (request === searching) say(error instanceof Error ? error.message : "Search failed.");
		}
	});

	// Press and hold the map to choose a spot that has no name.
	map.on("contextmenu", (event) => choose("Dropped pin", [event.lngLat.lng, event.lngLat.lat]));
}

function followCar(map: mapboxgl.Map) {
	let car: CarPosition | null = null;
	let seen = 0;
	const button = $<HTMLButtonElement>("find-car");
	const check = async () => {
		try {
			const response = await api("/location");
			if (!response.ok) return;
			const { location, updated } = (await response.json()) as { location: CarPosition | null; updated: number | null };
			car = location;
			seen = updated ?? 0;
			map.triggerRepaint();
		} catch { /* The last known place stays shown. */ }
		button.hidden = !car;
		const minutes = Math.round((Date.now() - seen) / 60000);
		button.textContent = minutes < 1 ? "Car · now" : `Car · last seen ${minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`} ago`;
	};
	button.addEventListener("click", () => { if (car) map.flyTo({ center: [car.lng, car.lat], zoom: 16, pitch: 45 }); });
	map.on("style.load", () => map.addLayer(shuttleLayer(() => car)));
	void check();
	window.setInterval(() => void check(), 10000);
}

$("send").addEventListener("click", async () => {
	if (!chosen) return;
	const [lng, lat] = chosen.coords;
	say("Sending…");
	try {
		const response = await api("/destination", { method: "PUT", body: JSON.stringify({ name: chosen.name, lat, lng }) });
		if (!response.ok) throw new Error();
		sentId = ((await response.json()) as { id: string }).id;
		$("chosen").hidden = true;
		say("Sent. Waiting for the car to collect it.");
	} catch {
		say("Could not send. Check your internet and try again.");
	}
});

// Says when the car has picked up what was sent.
window.setInterval(async () => {
	const id = sentId;
	if (!id) return;
	try {
		const response = await api("/destination");
		if (!response.ok) return;
		const { destination } = (await response.json()) as { destination: { id: string } | null };
		if (!destination && sentId === id) { sentId = null; say("The car has your destination."); }
	} catch { /* Asked again shortly. */ }
}, 5000);

async function loadStats() {
	const view = $("stats-view");
	try {
		const response = await api("/stats");
		if (!response.ok) throw new Error();
		const { stats, updated } = await response.json();
		renderStats(view, stats, updated);
	} catch {
		view.replaceChildren(element("p", "Could not load the stats. Check your internet."));
	}
	const unpair = element("button", "Unpair this phone");
	unpair.addEventListener("click", () => { localStorage.removeItem(KEY); location.reload(); });
	view.append(unpair);
}

function show(stats: boolean) {
	$("map-view").hidden = stats;
	$("stats-view").hidden = !stats;
	$("tab-map").setAttribute("aria-pressed", String(!stats));
	$("tab-stats").setAttribute("aria-pressed", String(stats));
	if (stats) void loadStats();
	else window.dispatchEvent(new Event("resize"));
}
$("tab-map").addEventListener("click", () => show(false));
$("tab-stats").addEventListener("click", () => show(true));

function start() {
	if (!code) { $("pair").hidden = false; return; }
	$("pair").hidden = true;
	$("main").hidden = false;
	void loadMap();
}

async function loadMap() {
	try {
		token = ((await (await fetch("/config")).json()) as { mapboxToken: string | null }).mapboxToken ?? "";
		if (token) startMap();
		else say("The map is not set up yet.");
	} catch {
		say("Could not load the map. Check your internet and reload.");
	}
}

$("pair-form").addEventListener("submit", (event) => {
	event.preventDefault();
	const typed = $<HTMLInputElement>("code").value.replace(/[\s-]/g, "").toUpperCase();
	if (!/^[0-9A-HJKMNP-TV-Z]{16}$/.test(typed)) { $("pair-error").textContent = "That code is not complete. It has 16 characters."; return; }
	code = typed;
	localStorage.setItem(KEY, code);
	start();
});

start();
