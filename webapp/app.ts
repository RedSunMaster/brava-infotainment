import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import "./styles.css";
import { DEV_ORIGIN } from "../src/constants";
import { ambientAppearance } from "../src/lib/ambientTheme";
import { resolveLocation, searchLocations, type Coordinates, type LocationResult } from "../src/lib/locationSearch";
import { MAP_STYLE, applyMapAppearance, applyTerrain } from "../src/lib/mapStyle";
import { element, explorePage, tripsPage } from "./stats";
import { dots } from "./dots";
import { SENT_KEY, sendTracker } from "./send";
import type { CarStats } from "../src/lib/carStats";
import { shuttleLayer, type CarPosition } from "./shuttle";
import { fogView } from "./fog";
import { setupPairing } from "./pairing";

const KEY = "brava-pairing-code";
const RECENT = "brava-recent";
let token = "";
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");

let code = localStorage.getItem(KEY) ?? "";
let position: Coordinates = DEV_ORIGIN;
interface Place { name: string; address: string; coords: Coordinates }
let chosen: Place | null = null;
let car: CarPosition | null = null;
let marker: mapboxgl.Marker | null = null;
let showPlace: (place: Place) => void = () => say("The map is still loading.");
let searching: AbortController | null = null;
let sent: (id: string, name: string) => void;

const api = (path: string, init: RequestInit = {}) =>
	fetch(path, { ...init, headers: { authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(10000) });

function say(message: string) {
	const status = $("status");
	status.textContent = message;
	status.hidden = !message;
}

function startMap() {
	const appearance = ambientAppearance(new Date(), position, null);
	mapboxgl.accessToken = token;
	// The same basemap, terrain and time-of-day lighting as the car.
	const map = new mapboxgl.Map({ container: "map", style: MAP_STYLE, config: { basemap: { lightPreset: appearance.period, showPointOfInterestLabels: true, show3dObjects: true, showLandmarkIcons: true } }, center: position, zoom: 11 });
	map.on("style.load", () => { applyTerrain(map); applyMapAppearance(map, appearance.period, null); });
	// You are the usual blue dot; the car is the shuttle.
	const locate = new mapboxgl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showUserHeading: true });
	map.addControl(locate, "top-right");
	// The sheet below grows and shrinks, and the map with it.
	// Not while another page is open: a map with no size cannot work out where anything is.
	new ResizeObserver(([{ contentRect }]) => { if (contentRect.width && contentRect.height) map.resize(); }).observe($("map-area"));
	locate.on("geolocate", (event) => { const { longitude, latitude } = (event as unknown as GeolocationPosition).coords; position = [longitude, latitude]; });
	map.once("load", () => locate.trigger());
	marker = new mapboxgl.Marker({ color: "#ffa032" });
	followCar(map);
	map.once("load", () => fogView(map, api, say, $<HTMLButtonElement>("fog")));

	showPlace = (place) => {
		chosen = place;
		marker!.setLngLat(place.coords).addTo(map);
		map.flyTo({ center: place.coords, zoom: 15 });
		$("chosen-name").textContent = place.name;
		$("chosen-address").textContent = place.address;
		$("chosen-distance").textContent = car ? `${away([car.lng, car.lat], place.coords)} from the car, in a straight line` : "";
		$("chosen").hidden = false;
		$("finder").hidden = true;
		say("");
	};

	async function pick(item: LocationResult) {
		try {
			const found = await resolveLocation(item, token, AbortSignal.timeout(10000));
			showPlace({ name: item.name, address: item.address, coords: found.coords });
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
			$("results").replaceChildren(...results.map((item) => placeRow(item.name, item.address, () => void pick(item))));
			$("results").hidden = !results.length;
			$("recents").hidden = !!results.length || !recent().length;
		} catch (error) {
			if (request === searching) say(error instanceof Error ? error.message : "Search failed.");
		}
	});

	// Clearing the box brings the recent places back.
	$("query").addEventListener("input", () => {
		if ($<HTMLInputElement>("query").value) return;
		searching?.abort();
		searching = null;
		$("results").hidden = true;
		say("");
		showRecent();
	});

	// Press and hold the map to choose a spot that has no name.
	onHold(map, ({ lng, lat }) => showPlace({ name: "Dropped pin", address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, coords: [lng, lat] }));
}

/** A right click, or a finger held still. iPhones send no "contextmenu" for a held finger, so touches are timed here. */
function onHold(map: mapboxgl.Map, held: (at: mapboxgl.LngLat) => void) {
	let timer = 0;
	let from: mapboxgl.Point | null = null;
	const cancel = () => { window.clearTimeout(timer); from = null; };
	map.on("touchstart", (event) => {
		cancel();
		if (event.points.length !== 1) return;
		from = event.point;
		timer = window.setTimeout(() => held(event.lngLat), 500);
	});
	// A finger is never quite still, so only a real move counts as dragging the map.
	map.on("touchmove", (event) => { if (from && (event.points.length !== 1 || event.point.dist(from) > 10)) cancel(); });
	map.on("touchend", cancel);
	map.on("touchcancel", cancel);
	// Android does send it, possibly before or after the timer: either way the same spot is chosen.
	map.on("contextmenu", (event) => { cancel(); held(event.lngLat); });
}

function followCar(map: mapboxgl.Map) {
	let seen = 0;
	const button = $<HTMLButtonElement>("find-car");
	const check = async () => {
		let failed = false;
		try {
			const response = await api("/location");
			if (!response.ok) throw new Error();
			const { location, updated } = (await response.json()) as { location: CarPosition | null; updated: number | null };
			car = location;
			seen = updated ?? 0;
			map.triggerRepaint();
		} catch { failed = true; /* The last known place stays shown. */ }
		button.disabled = !car;
		const minutes = Math.round((Date.now() - seen) / 60000);
		const ago = minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`;
		$("car-seen").textContent = car ? (minutes < 1 ? "Seen just now" : `Last seen ${ago} ago`)
			: failed ? "Can't reach Brava. Check your internet." : "No location from the car yet.";
	};
	button.addEventListener("click", () => { if (car) map.flyTo({ center: [car.lng, car.lat], zoom: 16, pitch: 45 }); });
	map.on("style.load", () => map.addLayer(shuttleLayer(() => car)));
	void check();
	window.setInterval(() => void check(), 10000);
}

function away([lng1, lat1]: Coordinates, [lng2, lat2]: Coordinates) {
	const rad = Math.PI / 180;
	const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
	const metres = 2 * 6371000 * Math.asin(Math.sqrt(h));
	return metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
}

function placeRow(name: string, address: string, choose: () => void) {
	const row = element("li"), button = element("button", name);
	button.type = "button";
	button.append(element("small", address));
	button.addEventListener("click", choose);
	row.append(button);
	return row;
}

/** The last few places sent from this phone. */
function recent(): Place[] {
	try {
		const saved = JSON.parse(localStorage.getItem(RECENT) ?? "[]") as Place[];
		return saved.filter((place) => typeof place?.name === "string" && Array.isArray(place.coords));
	} catch { return []; }
}

function showRecent() {
	const places = recent();
	$("recent-list").replaceChildren(...places.map((place) => placeRow(place.name, place.address, () => showPlace(place))));
	$("recents").hidden = !places.length || !$("results").hidden;
}

function closePlace() {
	chosen = null;
	marker?.remove();
	$("chosen").hidden = true;
	$("finder").hidden = false;
	showRecent();
}
$("chosen-close").addEventListener("click", closePlace);

$("send").addEventListener("click", async () => {
	const place = chosen;
	if (!place) return;
	const [lng, lat] = place.coords;
	const button = $<HTMLButtonElement>("send");
	button.disabled = true;
	button.textContent = "Sending…";
	say("");
	try {
		const response = await api("/destination", { method: "PUT", body: JSON.stringify({ name: place.name, lat, lng }) });
		if (!response.ok) throw new Error();
		sent(((await response.json()) as { id: string }).id, place.name);
		localStorage.setItem(RECENT, JSON.stringify([place, ...recent().filter((other) => other.coords.join() !== place.coords.join())].slice(0, 5)));
		$<HTMLInputElement>("query").value = "";
		$("results").hidden = true;
		closePlace();
	} catch {
		say("Could not send. Check your internet and try again.");
	}
	button.disabled = false;
	button.textContent = "Send to car";
});

type Tab = "car" | "trips" | "explore" | "settings";
let tab: Tab = "car";
let stats: { stats: CarStats | null; updated: number | null } | null = null;

function drawPage(name: "trips" | "explore", failed = false) {
	const header = element("header");
	header.append(dots(name));
	let body: Node[];
	if (stats?.stats) {
		const when = new Date(stats.updated ?? 0).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" });
		header.append(element("small", `${failed ? "Couldn't refresh. " : ""}From the car, ${when}`));
		body = name === "trips" ? tripsPage(stats.stats) : explorePage(stats.stats, () => {
			show("car");
			if ($("fog").getAttribute("aria-pressed") !== "true") $("fog").click();
		});
	} else {
		const message = failed ? "Could not load. Check your internet."
			: stats ? "Nothing from the car yet. It arrives within a minute or so of the car running with internet." : "Loading…";
		body = [element("p", message, "muted")];
	}
	$(`${name}-view`).replaceChildren(header, ...body);
}

async function loadStats() {
	let failed = false;
	try {
		const response = await api("/stats");
		if (!response.ok) throw new Error();
		stats = await response.json();
	} catch {
		failed = true;
	}
	$("profile").textContent = stats?.stats ? `Showing ${stats.stats.profile}'s car.` : "Paired.";
	if (tab === "trips" || tab === "explore") drawPage(tab, failed);
}

function show(next: Tab) {
	tab = next;
	for (const button of document.querySelectorAll<HTMLButtonElement>("nav button")) {
		const name = button.dataset.tab as Tab;
		$(`${name}-view`).hidden = name !== next;
		if (name === next) button.setAttribute("aria-current", "page");
		else button.removeAttribute("aria-current");
	}
	if (next === "trips" || next === "explore") drawPage(next);
	if (next !== "car") void loadStats();
}
for (const button of document.querySelectorAll<HTMLButtonElement>("nav button")) button.addEventListener("click", () => show(button.dataset.tab as Tab));
dots("settings", $("settings-title") as unknown as SVGSVGElement);

const confirmUnpair = (asking: boolean) => { $("unpair").hidden = asking; $("unpair-confirm").hidden = !asking; };
$("unpair").addEventListener("click", () => confirmUnpair(true));
$("unpair-no").addEventListener("click", () => confirmUnpair(false));
$("unpair-yes").addEventListener("click", () => {
	// Nothing about this car stays behind for the next one.
	for (const key of [KEY, RECENT, SENT_KEY]) localStorage.removeItem(key);
	location.reload();
});

function start() {
	if (!code) { $("pair").hidden = false; return; }
	$("pair").hidden = true;
	$("main").hidden = false;
	sent = sendTracker(api);
	showRecent();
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

setupPairing((typed) => {
	code = typed;
	localStorage.setItem(KEY, code);
	start();
});

start();
