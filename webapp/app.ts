import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import "./styles.css";
import { DEV_ORIGIN } from "../src/constants";
import { ambientAppearance } from "../src/lib/ambientTheme";
import { resolveLocation, searchLocations, type Coordinates, type LocationResult } from "../src/lib/locationSearch";
import { MAP_STYLE, applyMapAppearance, applyTerrain } from "../src/lib/mapStyle";
import { element, statsPage, weekSummary } from "./stats";
import { dayName, placeLabel, placesList, tripDetail, tripList as tripRows, tripRow, type RecentTrip, type TripActions } from "./trips";
import { dueList, odometerNow, type Book } from "../src/lib/logbook";
import { dots } from "./dots";
import { SENT_KEY, sendTracker } from "./send";
import type { CarStats } from "../src/lib/carStats";
import { shuttleLayer, type CarPosition } from "./shuttle";
import { fogView } from "./fog";
import { heatmapView } from "./heatmap";
import { HEATMAP_KEY } from "../src/lib/heatmapLayer";
import { endedPairing } from "./api";
import { ENDED_KEY, setupPairing } from "./pairing";
import { leaderboard, music, notifications, replay, stopNotifications, stopReplay, type SharedTrip } from "./extras";
import { liveShare, savedPlaces, stopList, STOPS_KEY, walkUrl, WATCH_KEY } from "./journey";
import { logbook } from "./logbook";
import { hasLink, readShared, type Shared } from "./shared";
import { backStack } from "./back";
import { forgetKept, keeping, KEPT_HEADER } from "./cache";
import { placeManager } from "./places";
import { exportNote, logTrips, RANGES, rangeOf, tripCsv, type LogTrip, type Range } from "./export";
import { fuelPerKm } from "../src/lib/logbook";
import { watchDrive } from "./watch";
import { carModel } from "./model";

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
/** Counts the places opened and searched for, so a link still waiting for signal gives way to whatever came after it. */
let opened = 0;
let car: CarPosition | null = null;
let marker: mapboxgl.Marker | null = null;
let searching: AbortController | null = null;
let sent: ReturnType<typeof sendTracker>;
let mapRef: mapboxgl.Map | null = null;
let stops: ReturnType<typeof stopList>;
let trips: SharedTrip[] = [];
let loadPlaces: () => Promise<void> = async () => {};
/** Settles once a place shared to the app has been shown, or cannot be yet. */
let sharing: Promise<void> = Promise.resolve();

const api = keeping(async (path, init = {}) => {
	const used = code;
	const response = await fetch(path, { ...init, headers: { authorization: `Bearer ${used}` }, signal: AbortSignal.timeout(10000) });
	// Not for a code that has been replaced meanwhile: that would throw the new one away.
	if (await endedPairing(response) && used === code) void pairingEnded();
	return response;
});

function say(message: string) {
	const status = $("status");
	status.textContent = message;
	status.hidden = !message;
	// The map, and the message on it, are out of sight while searching.
	const note = $("search-note");
	note.textContent = message;
	note.hidden = !message;
}

function startMap() {
	const appearance = ambientAppearance(new Date(), position, null);
	mapboxgl.accessToken = token;
	// The same basemap, terrain and time-of-day lighting as the car.
	const map = new mapboxgl.Map({ container: "map", style: MAP_STYLE, config: { basemap: { lightPreset: appearance.period, showPointOfInterestLabels: true, show3dObjects: true, showLandmarkIcons: true } }, center: chosen?.coords ?? position, zoom: chosen ? 15 : 11 });
	map.on("style.load", () => { applyTerrain(map); applyMapAppearance(map, appearance.period, null); });
	// You are the usual blue dot; the car is the shuttle.
	const locate = new mapboxgl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showUserHeading: true });
	map.addControl(locate, "top-right");
	// The sheet below grows and shrinks, and the map with it.
	// Not while another page is open: a map with no size cannot work out where anything is.
	new ResizeObserver(([{ contentRect }]) => { if (contentRect.width && contentRect.height) map.resize(); }).observe($("map-area"));
	locate.on("geolocate", (event) => { const { longitude, latitude } = (event as unknown as GeolocationPosition).coords; position = [longitude, latitude]; });
	// Going to where the phone is would take the map off a place that was shared to the app.
	map.once("load", () => void sharing.then(() => { if (!chosen) locate.trigger(); }));
	marker = new mapboxgl.Marker({ color: "#ffa032" });
	if (chosen) marker.setLngLat(chosen.coords).addTo(map);
	mapRef = map;
	map.on("style.load", () => map.addLayer(shuttleLayer(() => car)));
	drawFindCar();
	map.once("load", () => {
		fogView(map, api, say, $<HTMLButtonElement>("fog"));
		heatmapView(map, api, say, $<HTMLButtonElement>("heatmap"), $<HTMLButtonElement>("setting-heatmap"));
	});

	// Press and hold the map to choose a spot that has no name.
	onHold(map, ({ lng, lat }) => showPlace({ name: "Dropped pin", address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, coords: [lng, lat] }));
}

/** The search takes the whole screen while a place is being typed, so the keyboard does not crowd the results out. */
const fullSearch = (on: boolean) => $("home-view").classList.toggle("searching", on);

function showPlace(place: Place) {
	chosen = place;
	opened++;
	backToFinder = !$("finder").hidden;
	fullSearch(false);
	if (mapRef) {
		marker?.setLngLat(place.coords).addTo(mapRef);
		mapRef.flyTo({ center: place.coords, zoom: 15 });
	}
	$("chosen-name").textContent = place.name;
	$("chosen-address").textContent = place.address;
	$("chosen-distance").textContent = car ? `${away([car.lng, car.lat], place.coords)} from the car, in a straight line` : "";
	$("chosen").hidden = false;
	$("finder").hidden = true;
	$<HTMLDetailsElement>("save-place").open = false;
	$("save-place").hidden = !saver.shared();
	$("save-note").textContent = "";
	say("");
}

/** One search session covers the typing up to a chosen place, which is how Mapbox counts them. */
let session = crypto.randomUUID();
let typing = 0;

async function pick(item: LocationResult) {
	try {
		const found = await resolveLocation(item, token, AbortSignal.timeout(10000));
		session = crypto.randomUUID();
		showPlace({ name: item.name, address: item.address, coords: found.coords });
	} catch (error) {
		say(error instanceof Error ? error.message : "Could not find that place.");
	}
}

/** `quiet` is a search made while still typing: it only shows what it finds. */
async function runSearch(query: string, quiet: boolean) {
	window.clearTimeout(typing);
	searching?.abort();
	const request = (searching = new AbortController());
	if (!quiet) { opened++; say("Searching…"); }
	try {
		if (!token) await readToken().catch(() => { throw new Error("Search needs internet. Check your signal and try again."); });
		const { results, warning } = await searchLocations(query, position, token, request.signal, session);
		if (request !== searching) return;
		say(results.length ? warning ?? "" : "No places found.");
		$("results").replaceChildren(...results.map((item) => placeRow(item.name, item.address, () => void pick(item))));
		$("results").hidden = !results.length;
		$("recents").hidden = !!results.length || !recent().length;
	} catch (error) {
		if (request === searching && !quiet) say(error instanceof Error ? error.message : "Search failed.");
	}
}

function dropSearch() {
	window.clearTimeout(typing);
	searching?.abort();
	searching = null;
	$("results").hidden = true;
	say("");
}

$("search").addEventListener("submit", (event) => {
	event.preventDefault();
	const query = $<HTMLInputElement>("query").value.trim();
	if (!query) return;
	$<HTMLInputElement>("query").blur();
	if (hasLink(query)) void openShared(readShared("", query, ""));
	else void runSearch(query, false);
});
// iPhones cannot share to a web app, so there a link is copied in Maps and pasted here.
$("query").addEventListener("paste", (event) => {
	const text = event.clipboardData?.getData("text") ?? "";
	if (!hasLink(text)) return;
	event.preventDefault();
	dropSearch();
	$<HTMLInputElement>("query").value = text.trim();
	$<HTMLInputElement>("query").blur();
	void openShared(readShared("", text, ""));
});
if (/iPhone|iPad|iPod/.test(navigator.userAgent)) $<HTMLInputElement>("query").placeholder = "Search, or paste a Maps link";

$("query").addEventListener("input", () => {
	const query = $<HTMLInputElement>("query").value.trim();
	window.clearTimeout(typing);
	// Clearing the box brings the recent places back.
	if (!query) { dropSearch(); showRecent(); return; }
	// Suggestions once there is enough to go on and the typing has paused.
	if (query.length >= 3 && !hasLink(query)) typing = window.setTimeout(() => void runSearch(query, true), 400);
});
$("query").addEventListener("focus", () => fullSearch(true));
$("pick-on-map").addEventListener("click", () => fullSearch(false));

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

/** Where the car is, which has to show with no map: a basement car park is where it is wanted most. */
function followCar() {
	let seen = 0;
	const check = async () => {
		let failed = false, offline = false;
		try {
			const response = await api("/location");
			if (!response.ok) throw new Error();
			offline = response.headers.has(KEPT_HEADER);
			const { location, updated } = (await response.json()) as { location: CarPosition | null; updated: number | null };
			car = location;
			seen = updated ?? 0;
			mapRef?.triggerRepaint();
		} catch { failed = true; /* The last known place stays shown. */ }
		drawFindCar();
		const walk = $<HTMLAnchorElement>("walk");
		walk.hidden = !car;
		if (car) walk.href = walkUrl(car);
		const minutes = Math.round((Date.now() - seen) / 60000);
		const ago = minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`;
		$("car-seen").textContent = car ? (minutes < 1 ? "Seen just now" : `Last seen ${ago} ago`) + (offline ? " · you're offline" : "")
			: failed ? "Can't reach Brava. Check your internet." : "No location from the car yet.";
		drawCarTitle();
	};
	void check();
	window.setInterval(() => void check(), 10000);
}

const drawFindCar = () => { $<HTMLButtonElement>("find-car").disabled = !car || !mapRef; };
$("find-car").addEventListener("click", () => { if (car) mapRef?.flyTo({ center: [car.lng, car.lat], zoom: 16, pitch: 45 }); });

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
	backToFinder = false;
	marker?.remove();
	$("chosen").hidden = true;
	$("finder").hidden = !toFinder;
	fullSearch(toFinder);
	showRecent();
}
$("chosen-close").addEventListener("click", () => closePlace());

function openFinder() {
	$("finder").hidden = false;
	fullSearch(true);
	showRecent();
	$<HTMLInputElement>("query").focus();
}
function closeFinder() {
	opened++;
	dropSearch();
	$<HTMLInputElement>("query").value = "";
	$("finder").hidden = true;
	fullSearch(false);
}
$("open-finder").addEventListener("click", openFinder);
$("finder-close").addEventListener("click", closeFinder);

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-save]")) button.addEventListener("click", async () => {
	if (!chosen) return;
	$("save-note").textContent = "Saving…";
	const ok = await saver.save(button.dataset.save as "home" | "work" | "favourite", chosen);
	$("save-note").textContent = ok ? "Saved. The car adds it the next time it is online." : "Could not save that. Check your internet and try again.";
});

$("add-stop").addEventListener("click", () => {
	if (!chosen) return;
	if (!stops.add(chosen)) { say("That is as many stops as a trip can have."); return; }
	$<HTMLInputElement>("query").value = "";
	dropSearch();
	closePlace(true);
});

/** A place shared to the app from somewhere else on the phone. */
async function receiveShared() {
	const params = new URLSearchParams(location.search);
	const shared = readShared(params.get("title") ?? "", params.get("text") ?? "", params.get("url") ?? "");
	if (location.search) history.replaceState(null, "", "/");
	if (shared) await openShared(shared);
}

/** Shows a shared or pasted place. A short link has to be looked up first, which waits for signal if there is none. */
async function openShared(shared: Shared | null) {
	const mine = ++opened;
	if (shared?.kind === "short") {
		const { name, url } = shared;
		say("Reading the link…");
		try {
			const response = await api(`/resolve?url=${encodeURIComponent(url)}`);
			shared = response.ok ? readShared(name, name, ((await response.json()) as { url: string }).url) : name ? { kind: "search", query: name } : null;
		} catch {
			window.setTimeout(() => { if (mine === opened) void openShared({ kind: "short", name, url }); }, 10000);
			if (mine === opened) say("No signal. The place opens once this phone is connected.");
			return;
		}
		if (mine !== opened) return;
	}
	say(shared ? "" : "Couldn't read that link. Search for the place instead.");
	if (shared?.kind === "place") { $<HTMLInputElement>("query").value = ""; showPlace({ name: shared.name, address: "From the link", coords: shared.coords }); }
	else if (shared?.kind === "search") {
		$("finder").hidden = false;
		fullSearch(true);
		$<HTMLInputElement>("query").value = shared.query;
		void runSearch(shared.query, false);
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
	const body = JSON.stringify({ name: place.name, lat, lng, stops: stops.all() });
	try {
		const response = await api("/destination", { method: "PUT", body }).catch((): null => null);
		// No signal, or the relay is having trouble: it waits on the phone.
		if (!response || response.status >= 500) sent.queue(body, place.name);
		else if (response.ok) sent.sent(((await response.json()) as { id: string }).id, place.name);
		else throw new Error();
		localStorage.setItem(RECENT, JSON.stringify([place, ...recent().filter((other) => other.coords.join() !== place.coords.join())].slice(0, 5)));
		$<HTMLInputElement>("query").value = "";
		$("results").hidden = true;
		stops.clear();
		closePlace(false);
	} catch {
		say("Could not send that. Try again.");
	}
	button.disabled = false;
	button.textContent = "Send to car";
});

type Tab = "home" | "trips" | "car" | "model" | "settings";
let tab: Tab = "home";
const model = carModel($("model-view"), $("model-note"), $("model-retry"));
$("model-retry").addEventListener("click", () => void model.open());
let stats: { stats: CarStats | null; updated: number | null } | null = null;
let statsFailed = false;
let statsKept = false;
/** Trips older than the latest, asked for only when wanted. */
let older: RecentTrip[] = [];
let olderShown = 0;
let exportRange: Range = "month";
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

/** `oldest` is when the oldest trip the car keeps began. Older cars do not say. */
interface History { trips: RecentTrip[]; oldest?: number }

async function loadHistory(): Promise<History | null> {
	const response = await api("/history").catch((): null => null);
	if (!response?.ok) return null;
	return ((await response.json()) as { value: History | null }).value ?? { trips: [] };
}

/** The latest trips, and as many older ones as have been asked for. */
function allTrips(latest: RecentTrip[]): RecentTrip[] {
	const oldest = latest[latest.length - 1]?.start ?? Infinity;
	return [...latest, ...older.filter((trip) => trip.start < oldest).slice(0, olderShown)];
}

function olderButton(latest: RecentTrip[]): Node[] {
	const oldest = latest[latest.length - 1]?.start ?? Infinity;
	// With fewer than the car sends at once, there is nothing older to ask for.
	if (latest.length < 20 || (olderShown && older.filter((trip) => trip.start < oldest).length <= olderShown)) return [];
	const button = element("button", "Show older trips", "wide");
	button.type = "button";
	button.addEventListener("click", async () => {
		button.disabled = true;
		const found = await loadHistory();
		if (found) { older = found.trips; olderShown += 50; drawTrips(); }
		else { button.disabled = false; button.textContent = "Could not load. Try again"; }
	});
	return [button];
}

/** Saves the trip log as a spreadsheet: shared on a phone that can, otherwise downloaded. One card, so it stays open as the page redraws. */
function exportCard(latestTrips: () => RecentTrip[]): Node {
	const card = element("article"), details = element("details"), select = element("select"), button = element("button", "Export", "primary wide"), note = element("small", "", "muted");
	let history: History | null = null;
	for (const [value, label] of RANGES) {
		const option = element("option", label);
		option.value = value;
		select.append(option);
	}
	select.value = exportRange;
	select.setAttribute("aria-label", "Which trips");
	select.addEventListener("change", () => { exportRange = select.value as Range; });
	button.type = "button";
	note.setAttribute("role", "status");
	// Fetched on opening: a phone only lets a file be shared straight after a tap. Nothing is exported before it arrives, as
	// the few latest trips would pass for the whole log.
	const fetchHistory = async () => {
		button.disabled = true;
		note.textContent = "Loading the trips…";
		history = await loadHistory();
		button.disabled = false;
		button.textContent = history ? "Export" : "Try again";
		note.textContent = history ? "" : "Could not load the trips. Check your internet.";
	};
	details.addEventListener("toggle", () => { if (details.open) void fetchHistory(); });
	button.addEventListener("click", () => {
		if (!history) { void fetchHistory(); return; }
		const [from, to] = rangeOf(exportRange, new Date());
		const known = logTrips<LogTrip>(history.trips, latestTrips());
		const chosenTrips = known.filter((trip) => trip.start >= from && trip.start < to);
		note.textContent = exportNote(chosenTrips.length, from, known, history.oldest ?? null);
		if (!chosenTrips.length) return;
		const name = `brava-trips-${new Date().toLocaleDateString("en-CA")}.csv`;
		// The mark at the start tells a spreadsheet the file is UTF-8.
		const file = new File(["\ufeff", tripCsv(chosenTrips, logbookDoc?.tags ?? {})], name, { type: "text/csv" });
		if (navigator.canShare?.({ files: [file] })) { void navigator.share({ files: [file] }).catch((): void => undefined); return; }
		const link = element("a");
		link.href = URL.createObjectURL(file);
		link.download = name;
		link.click();
		window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
	});
	details.append(element("summary", "Export the trip log"), element("p", "A spreadsheet of your trips, with those you marked Business or Personal.", "muted"), select, button, note);
	card.append(details);
	return card;
}

const tripActions: TripActions = {
	replay: playTrip,
	goTo,
	tagOf: (trip) => logbookDoc?.tags?.[String(trip.start)],
	setTag: async (trip, tag) => {
		const saved = await book.tag(trip.start, tag);
		if (saved) logbookDoc = saved;
		return !!saved;
	},
	mapToken: () => token,
	fuelCost: (metres) => {
		const perKm = logbookDoc && fuelPerKm(logbookDoc.entries);
		return perKm ? (metres / 1000) * perKm : null;
	},
};

const exporter = exportCard(recentTrips);

function drawTrips() {
	const view = $("trips-view");
	const data = stats?.stats;
	if (data && openTrip) {
		const current = allTrips(data.recentTrips).find((trip) => trip.start === openTrip!.start) ?? openTrip;
		view.replaceChildren(...tripDetail(current, trips, tripActions, () => { openTrip = null; drawTrips(); }));
		// Only on opening: the refresh every minute leaves the page where it is.
		if (view.dataset.trip !== String(current.start)) view.scrollTop = 0;
		view.dataset.trip = String(current.start);
		return;
	}
	delete view.dataset.trip;
	const header = element("header");
	header.append(dots("trips"));
	let body: Node[];
	if (data) {
		const when = new Date(stats!.updated ?? 0).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" });
		header.append(element("small", `${statsFailed ? "Couldn't refresh. " : statsKept ? "You're offline. " : ""}From the car, ${when}`));
		body = [weekSummary(data), partButtons()];
		if (tripsPart === "trips") {
			body.push(...tripRows(allTrips(data.recentTrips), trips, (trip) => { openTrip = trip; drawTrips(); }), ...olderButton(data.recentTrips));
			if (data.recentTrips.length) body.push(exporter);
		} else if (tripsPart === "places") body.push(...placesList(data.places, goTo));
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
const saver = placeManager(api, () => stats?.stats?.profile ?? null);
$("car-view").append(book.card, saver.card, musicCard.card);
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
		statsKept = response.headers.has(KEPT_HEADER);
		statsFailed = false;
	} catch {
		statsFailed = true;
	}
	$("profile").textContent = stats?.stats ? `Showing ${stats.stats.profile}'s car.` : "Paired.";
	sent.refresh();
	drawHome();
	if (tab === "trips") drawTrips();
	// After the stats, which say how far the car has driven.
	if (tab === "car") void book.load();
}

function show(next: Tab) {
	if (next !== "trips") openTrip = null;
	if (next === "model") void model.open();
	else if (tab === "model") model.close();
	tab = next;
	for (const button of document.querySelectorAll<HTMLButtonElement>("nav button")) {
		const name = button.dataset.tab as Tab;
		$(`${name}-view`).hidden = name !== next;
		if (name === next) button.setAttribute("aria-current", "page");
		else button.removeAttribute("aria-current");
	}
	if (!code) { visit(next === "model"); return; }
	if (next === "trips") drawTrips();
	void loadStats();
	if (next === "home") { void loadPlaces(); void saver.load(); }
	if (next === "car") { void musicCard.load(); void saver.load(); }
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
	forgetCar();
	location.reload();
});

function forgetCar() {
	for (const key of [KEY, RECENT, SENT_KEY, STOPS_KEY, HEATMAP_KEY, WATCH_KEY]) localStorage.removeItem(key);
	forgetKept();
}

/** The car has ended this pairing, and with it everything it had shared: back to the first screen, which says so. */
let ending = false;
async function pairingEnded() {
	if (ending) return;
	ending = true;
	// A subscription left behind would look turned on after pairing again, and never be sent anything.
	const ended = code;
	await Promise.race([stopNotifications(api).catch((): void => undefined), new Promise((resolve) => window.setTimeout(resolve, 3000))]);
	if (code !== ended) return;
	forgetCar();
	localStorage.setItem(ENDED_KEY, "1");
	location.reload();
}

/** The 3D car is there for anyone. With no car paired, it and the way back to the pairing screen are the only tabs. */
function visit(open: boolean) {
	$("pair").hidden = open;
	$("main").hidden = !open;
	$("main").classList.toggle("visiting", open);
}
$("see-model").addEventListener("click", () => show("model"));

function start() {
	const sync = backStack(window, depth, back);
	new MutationObserver(sync).observe($("main"), { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
	if (code) startPaired();
	else $("pair").hidden = false;
}

function startPaired() {
	$("pair").hidden = true;
	$("main").hidden = false;
	sent = sendTracker(api, () => !!(stats?.stats as { offersOnTrip?: boolean } | null | undefined)?.offersOnTrip);
	stops = stopList();
	liveShare(api, say);
	loadPlaces = savedPlaces(api, (place) => showPlace(place));
	void loadPlaces();
	void saver.load();
	showRecent();
	followCar();
	// Before the map, which may be a long time coming, or not come at all.
	sharing = receiveShared();
	void loadMap();
	void loadStats();
	// Opened with no signal: the map and everything else catch up when it returns.
	window.addEventListener("online", () => { void loadMap(); void loadStats(); void loadPlaces(); });
}

/** How many things are open over the home screen, each of which Back closes in turn. */
function depth() {
	if (tab !== "home") return tab === "trips" && openTrip ? 2 : 1;
	const finder = !$("finder").hidden || (!!chosen && backToFinder);
	return Number(finder) + Number(!!chosen) + Number(!$("replay-stop").hidden);
}

function back() {
	if (tab === "trips" && openTrip) { openTrip = null; drawTrips(); }
	else if (tab !== "home") show("home");
	else if (chosen) closePlace();
	else if (!$("replay-stop").hidden) stopReplay();
	else closeFinder();
}

/** The map's and the search's token. */
async function readToken() {
	const response = await fetch("/config", { signal: AbortSignal.timeout(10000) });
	if (!response.ok) throw new Error();
	token = ((await response.json()) as { mapboxToken: string | null }).mapboxToken ?? "";
}

const NO_MAP = "Could not load the map. It is tried again when there is signal.";
let mapTimer = 0;
let mapLoading = false;
let mapFailed = false;
async function loadMap() {
	window.clearTimeout(mapTimer);
	if (mapRef || mapLoading) return;
	mapLoading = true;
	try {
		await readToken();
	} catch {
		// Said once: the message is in the way of anything else said since.
		if (!mapFailed) say(NO_MAP);
		mapFailed = true;
		mapTimer = window.setTimeout(() => void loadMap(), 15000);
		return;
	} finally { mapLoading = false; }
	if ($("status").textContent === NO_MAP) say("");
	if (!token) { say("The map is not set up yet."); return; }
	try { startMap(); } catch { say("This phone could not show the map."); }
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
	setupPairing(code, async (typed) => {
		const another = !!code;
		if (another) {
			ending = true;
			await stopNotifications(api).catch((): void => undefined);
			forgetCar();
		}
		code = typed;
		localStorage.setItem(KEY, code);
		localStorage.removeItem(ENDED_KEY);
		if (another) location.reload();
		else startPaired();
	});
	start();
}
