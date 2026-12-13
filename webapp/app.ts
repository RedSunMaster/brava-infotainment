import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import "./styles.css";
import { DEV_ORIGIN } from "../src/constants";
import { ambientAppearance } from "../src/lib/ambientTheme";
import { resolveLocation, searchLocations, type Coordinates, type LocationResult } from "../src/lib/locationSearch";
import { MAP_STYLE, applyMapAppearance, applyTerrain } from "../src/lib/mapStyle";
import { element, statsPage, weekSummary } from "./stats";
import { dayName, placeLabel, placesList, tripDetail, tripList as tripRows, tripRow, type RecentTrip } from "./trips";
import { dueList, odometerNow, type Book } from "../src/lib/logbook";
import { dots } from "./dots";
import { SENT_KEY, sendTracker } from "./send";
import type { CarStats } from "../src/lib/carStats";
import { shuttleLayer, type CarPosition } from "./shuttle";
import { fogView } from "./fog";
import { heatmapView } from "./heatmap";
import { HEATMAP_KEY } from "../src/lib/heatmapLayer";
import { setupPairing } from "./pairing";
import { leaderboard, music, notifications, replay, stopNotifications, stopReplay, type SharedTrip } from "./extras";
import { liveShare, savedPlaces, stopList, STOPS_KEY, walkUrl } from "./journey";
import { logbook } from "./logbook";
import { readShared } from "./shared";
import { watchDrive } from "./watch";

const KEY = "brava-pairing-code";
const RECENT = "brava-recent";
let token = "";
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");

let code = localStorage.getItem(KEY) ?? "";
let position: Coordinates = DEV_ORIGIN;
interface Place { name: string; address: string; coords: Coordinates }
let chosen: Place | null = null;
/** Whether closing the chosen place goes back to the search it was found in. */
let backToFinder = false;
let car: CarPosition | null = null;
let marker: mapboxgl.Marker | null = null;
let showPlace: (place: Place) => void = () => say("The map is still loading.");
let searching: AbortController | null = null;
let sent: (id: string, name: string) => void;
let mapRef: mapboxgl.Map | null = null;
let stops: ReturnType<typeof stopList>;
let trips: SharedTrip[] = [];
let loadPlaces: () => Promise<void> = async () => {};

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
	mapRef = map;
	followCar(map);
	map.once("load", () => {
		fogView(map, api, say, $<HTMLButtonElement>("fog"));
		heatmapView(map, api, say, $<HTMLButtonElement>("heatmap"), $<HTMLButtonElement>("setting-heatmap"));
	});

	showPlace = (place) => {
		chosen = place;
		backToFinder = !$("finder").hidden;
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
	map.once("load", () => void receiveShared());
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
		const walk = $<HTMLAnchorElement>("walk");
		walk.hidden = !car;
		if (car) walk.href = walkUrl(car);
		const minutes = Math.round((Date.now() - seen) / 60000);
		const ago = minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`;
		$("car-seen").textContent = car ? (minutes < 1 ? "Seen just now" : `Last seen ${ago} ago`)
			: failed ? "Can't reach Brava. Check your internet." : "No location from the car yet.";
		drawCarTitle();
	};
	button.addEventListener("click", () => { if (car) map.flyTo({ center: [car.lng, car.lat], zoom: 16, pitch: 45 }); });
	map.on("style.load", () => map.addLayer(shuttleLayer(() => car)));
	void check();
	window.setInterval(() => void check(), 10000);
}

function away([lng1, lat1]: Coordinates, [lng2, lat2]: Coordinates): string;
function away(from: Coordinates, to: Coordinates, inMetres: true): number;
function away([lng1, lat1]: Coordinates, [lng2, lat2]: Coordinates, inMetres = false): string | number {
	const rad = Math.PI / 180;
	const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
	const metres = 2 * 6371000 * Math.asin(Math.sqrt(h));
	if (inMetres) return metres;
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

/** Back from a chosen place: to the search it came from, or to the car's summary. */
function closePlace(toFinder = backToFinder) {
	chosen = null;
	marker?.remove();
	$("chosen").hidden = true;
	$("finder").hidden = !toFinder;
	showRecent();
}
$("chosen-close").addEventListener("click", () => closePlace());

function openFinder() {
	$("finder").hidden = false;
	showRecent();
	$<HTMLInputElement>("query").focus();
}
$("open-finder").addEventListener("click", openFinder);
$("finder-close").addEventListener("click", () => {
	searching?.abort();
	searching = null;
	$<HTMLInputElement>("query").value = "";
	$("results").hidden = true;
	$("finder").hidden = true;
	say("");
});

$("add-stop").addEventListener("click", () => {
	if (!chosen) return;
	if (!stops.add(chosen)) { say("That is as many stops as a trip can have."); return; }
	$<HTMLInputElement>("query").value = "";
	$("results").hidden = true;
	closePlace(true);
});

/** A place shared to the app from somewhere else on the phone. */
async function receiveShared() {
	const params = new URLSearchParams(location.search);
	let shared = readShared(params.get("title") ?? "", params.get("text") ?? "", params.get("url") ?? "");
	if (location.search) history.replaceState(null, "", "/");
	if (shared?.kind === "short") {
		say("Reading the link…");
		const name: string = shared.name;
		try {
			const response = await api(`/resolve?url=${encodeURIComponent(shared.url)}`);
			if (!response.ok) throw new Error();
			shared = readShared(name, name, ((await response.json()) as { url: string }).url);
		} catch { shared = name ? { kind: "search", query: name } : null; }
		say(shared ? "" : "Couldn't read that link. Search for the place instead.");
	}
	if (shared?.kind === "place") showPlace({ name: shared.name, address: "Shared to Brava", coords: shared.coords });
	else if (shared?.kind === "search") {
		$("finder").hidden = false;
		$<HTMLInputElement>("query").value = shared.query;
		$<HTMLFormElement>("search").requestSubmit();
	}
}

$("send").addEventListener("click", async () => {
	const place = chosen;
	if (!place) return;
	const [lng, lat] = place.coords;
	const button = $<HTMLButtonElement>("send");
	button.disabled = true;
	button.textContent = "Sending…";
	say("");
	try {
		const response = await api("/destination", { method: "PUT", body: JSON.stringify({ name: place.name, lat, lng, stops: stops.all() }) });
		if (!response.ok) throw new Error();
		sent(((await response.json()) as { id: string }).id, place.name);
		localStorage.setItem(RECENT, JSON.stringify([place, ...recent().filter((other) => other.coords.join() !== place.coords.join())].slice(0, 5)));
		$<HTMLInputElement>("query").value = "";
		$("results").hidden = true;
		stops.clear();
		closePlace(false);
	} catch {
		say("Could not send. Check your internet and try again.");
	}
	button.disabled = false;
	button.textContent = "Send to car";
});

type Tab = "home" | "trips" | "car" | "settings";
let tab: Tab = "home";
let stats: { stats: CarStats | null; updated: number | null } | null = null;
let statsFailed = false;
let logbookDoc: Book | null = null;
type TripsPart = "trips" | "places" | "stats";
let tripsPart: TripsPart = "trips";
let openTrip: RecentTrip | null = null;

const recentTrips = (): RecentTrip[] => stats?.stats?.recentTrips ?? [];

/** "Parked at Home" when the car is where its last trip ended. */
function drawCarTitle() {
	const last = recentTrips()[0];
	const there = car && last?.to && last.toName && away([car.lng, car.lat], last.to, true) <= 250;
	$("car-title").textContent = there ? `Parked at ${placeLabel(last.toName)}` : "Your car";
}

function goTo(name: string, coords: Coordinates) {
	show("home");
	requestAnimationFrame(() => showPlace({ name, address: "From your trips", coords }));
}

/** The car at a glance, under the map: its last drive and what is coming up. */
function drawHome() {
	drawCarTitle();
	const last = recentTrips()[0];
	$("last").hidden = !last;
	if (last) $("last-drive").replaceChildren(tripRow(last, trips, (trip) => { openTrip = trip; tripsPart = "trips"; show("trips"); }));

	const items: HTMLElement[] = [];
	const item = (title: string, detail: string, tone = "", open?: () => void) => {
		const row = element("li", undefined, tone);
		row.append(element("span", title), element("b", detail));
		if (open) { row.classList.add("tap"); row.tabIndex = 0; row.setAttribute("role", "button"); row.addEventListener("click", open); }
		items.push(row);
	};
	const toCar = () => show("car");
	if (logbookDoc) {
		const due = dueList(logbookDoc, odometerNow(logbookDoc, stats?.stats?.carDistanceM ?? null), new Date());
		for (const entry of due) item(entry.title, entry.detail, entry.soon ? "soon" : "", toCar);
		if (!due.length) item("WOF and rego", "Add dates", "", toCar);
	}
	const streak = stats?.stats?.streaks.days ?? 0;
	if (streak > 1 && !recentTrips().some((trip) => dayName(trip.start) === "Today")) item(`${streak}-day streak`, "Drive today to keep it");
	$("attention").replaceChildren(...items);
	$("attention-box").hidden = !items.length;
}

function partButtons() {
	const row = element("div", undefined, "chips parts");
	for (const [part, label] of [["trips", "Trips"], ["places", "Places"], ["stats", "Stats"]] as const) {
		const button = element("button", label, "chip");
		button.type = "button";
		button.setAttribute("aria-pressed", String(tripsPart === part));
		button.addEventListener("click", () => { tripsPart = part; openTrip = null; drawTrips(); });
		row.append(button);
	}
	return row;
}

function drawTrips() {
	const view = $("trips-view");
	const data = stats?.stats;
	if (data && openTrip) {
		const current = data.recentTrips.find((trip) => trip.start === openTrip!.start) ?? openTrip;
		view.replaceChildren(...tripDetail(current, trips, { replay: playTrip, goTo }, () => { openTrip = null; drawTrips(); }));
		view.scrollTop = 0;
		return;
	}
	const header = element("header");
	header.append(dots("trips"));
	let body: Node[];
	if (data) {
		const when = new Date(stats!.updated ?? 0).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" });
		header.append(element("small", `${statsFailed ? "Couldn't refresh. " : ""}From the car, ${when}`));
		body = [weekSummary(data), partButtons()];
		if (tripsPart === "trips") body.push(...tripRows(data.recentTrips, trips, (trip) => { openTrip = trip; drawTrips(); }));
		else if (tripsPart === "places") body.push(...placesList(data.places, goTo));
		else body.push(...statsPage(data, () => {
			show("home");
			if ($("fog").getAttribute("aria-pressed") !== "true") $("fog").click();
		}), ...leaderboard(data.drivers ?? []));
	} else {
		const message = statsFailed ? "Could not load. Check your internet."
			: stats ? "Nothing from the car yet. It arrives within a minute or so of the car running with internet." : "Loading…";
		body = [element("p", message, "muted")];
	}
	view.replaceChildren(header, ...body);
}

const book = logbook(api, () => stats?.stats?.carDistanceM ?? null);
const musicCard = music(api);
const notifyCard = notifications(api);
$("car-view").append(book.card, musicCard.card);
$("settings-view").append(notifyCard.card);

function playTrip(trip: SharedTrip) {
	if (!mapRef) return;
	show("home");
	$("replay-stop").hidden = false;
	// After the tab is on screen again, so the map has its size.
	requestAnimationFrame(() => { mapRef!.resize(); replay(mapRef!, trip, () => { $("replay-stop").hidden = true; }); });
}
$("replay-stop").addEventListener("click", stopReplay);

async function loadTrips() {
	const response = await api("/tracks").catch((): null => null);
	if (response?.ok) trips = ((await response.json()) as { value: { trips: SharedTrip[] } | null }).value?.trips ?? [];
}

async function loadLogbook() {
	const response = await api("/logbook").catch((): null => null);
	if (response?.ok) logbookDoc = ((await response.json()) as { value: Book | null }).value ?? { entries: [], reminders: {}, odometer: null };
}

async function loadStats() {
	await Promise.all([loadTrips(), loadLogbook()]).catch((): void => undefined);
	try {
		const response = await api("/stats");
		if (!response.ok) throw new Error();
		stats = await response.json();
		statsFailed = false;
	} catch {
		statsFailed = true;
	}
	$("profile").textContent = stats?.stats ? `Showing ${stats.stats.profile}'s car.` : "Paired.";
	drawHome();
	if (tab === "trips") drawTrips();
	// After the stats, which say how far the car has driven.
	if (tab === "car") void book.load();
}

function show(next: Tab) {
	if (next !== "trips") openTrip = null;
	tab = next;
	for (const button of document.querySelectorAll<HTMLButtonElement>("nav button")) {
		const name = button.dataset.tab as Tab;
		$(`${name}-view`).hidden = name !== next;
		if (name === next) button.setAttribute("aria-current", "page");
		else button.removeAttribute("aria-current");
	}
	if (next === "trips") drawTrips();
	void loadStats();
	if (next === "home") void loadPlaces();
	if (next === "car") void musicCard.load();
	if (next === "settings") void notifyCard.load();
}
for (const button of document.querySelectorAll<HTMLButtonElement>("nav button")) button.addEventListener("click", () => {
	// Tapping Trips again goes back to the list.
	if (button.dataset.tab === "trips" && tab === "trips") { openTrip = null; drawTrips(); }
	else show(button.dataset.tab as Tab);
});
dots("settings", $("settings-title") as unknown as SVGSVGElement);
dots("car", $("car-title-dots") as unknown as SVGSVGElement);
// The car's summary stays fresh while the app is open.
window.setInterval(() => { if (code && document.visibilityState === "visible") void loadStats(); }, 60000);

const confirmUnpair = (asking: boolean) => { $("unpair").hidden = asking; $("unpair-confirm").hidden = !asking; };
$("unpair").addEventListener("click", () => confirmUnpair(true));
$("unpair-no").addEventListener("click", () => confirmUnpair(false));
$("unpair-yes").addEventListener("click", async () => {
	await stopNotifications(api).catch((): void => undefined);
	// Nothing about this car stays behind for the next one.
	for (const key of [KEY, RECENT, SENT_KEY, STOPS_KEY, HEATMAP_KEY]) localStorage.removeItem(key);
	location.reload();
});

function start() {
	if (!code) { $("pair").hidden = false; return; }
	$("pair").hidden = true;
	$("main").hidden = false;
	sent = sendTracker(api);
	stops = stopList();
	liveShare(api, say);
	loadPlaces = savedPlaces(api, (place) => showPlace(place));
	void loadPlaces();
	showRecent();
	void loadMap();
	void loadStats();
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

// The app is pinned to the screen, but a phone may still have scrolled the page to show the search box over the keyboard.
// Once the keyboard is gone, put it back so the tab bar is on screen.
const unscroll = () => { if (window.scrollY || document.scrollingElement?.scrollTop) window.scrollTo(0, 0); };
document.addEventListener("focusout", () => window.setTimeout(unscroll, 100));
window.visualViewport?.addEventListener("resize", unscroll);

// A live link shows only the drive it was made for, whether or not this phone is paired.
const watching = /^#watch=([a-f0-9]{32})$/.exec(location.hash)?.[1];
if (watching) void watchDrive(watching);
else {
	setupPairing((typed) => {
		code = typed;
		localStorage.setItem(KEY, code);
		start();
	});
	start();
}
