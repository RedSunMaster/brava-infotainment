/** The Trips tab: trips named by where they went, a trip's own page, and the places the car goes most. */
import type { CarStats } from "../src/lib/carStats";
import { element } from "./stats";
import type { SharedTrip } from "./extras";
import { shortName } from "../src/lib/tripNames";
import { mapPicture, routeView, type LngLat } from "./routeMap";

export type RecentTrip = CarStats["recentTrips"][number];
export type PlaceVisit = CarStats["places"][number];

export const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
export const minutes = (seconds: number) => {
	const m = Math.max(1, Math.round(seconds / 60));
	return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const time = (at: number) => new Date(at).toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" });
const dayKey = (at: number) => new Date(at).toDateString();
export function dayName(at: number, now = Date.now()) {
	if (dayKey(at) === dayKey(now)) return "Today";
	if (dayKey(at) === dayKey(now - 86400000)) return "Yesterday";
	return new Date(at).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short" });
}

/** A place's name as shown: never its whole address, even from a car that sends one. */
export const placeLabel = (name: string | null | undefined) => (name ? shortName(name) : null);

/** "Home → Countdown Hornby", or as much of it as is known. Cars that send no names yet still get a title. */
export function tripTitle(trip: RecentTrip) {
	const from = placeLabel(trip.fromName), to = placeLabel(trip.toName);
	if (from && to) return from === to ? `Round trip from ${from}` : `${from} → ${to}`;
	if (to) return `To ${to}`;
	if (from) return `From ${from}`;
	return `${km(trip.distanceM)} drive`;
}

/** The trip's line, drawn to fit a box: its route when the car shares routes, else straight from start to end. */
export function routeSvg(points: readonly LngLat[], width: number, height: number, pad = 4) {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("class", "route");
	if (points.length < 2) return svg;
	const { at: place } = routeView(points, width, height, pad);
	const at = (i: number) => place(points[i]).map((n) => n.toFixed(1)).join(",");
	const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
	path.setAttribute("d", `M${points.map((_, i) => at(i)).join("L")}`);
	path.setAttribute("class", "line");
	svg.append(path);
	for (const [i, kind] of [[0, "start"], [points.length - 1, "end"]] as const) {
		const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
		const [cx, cy] = at(i).split(",");
		dot.setAttribute("cx", cx); dot.setAttribute("cy", cy); dot.setAttribute("r", String(Math.min(6, Math.max(2.5, width / 16))));
		dot.setAttribute("class", kind);
		svg.append(dot);
	}
	return svg;
}

/** The last map picture shown. The page is redrawn every minute, and the same picture must not flash each time. */
let picture: HTMLImageElement | null = null;

/** The trip's line over a map of where it went. With no signal or no map token it is the line alone, on a blank card. */
function routeCard(points: readonly LngLat[], token: string) {
	const [width, height, pad] = [320, 180, 24];
	const box = element("div", undefined, "route-map");
	if (token && points.length >= 2) {
		const src = mapPicture(routeView(points, width, height, pad), width, height, token);
		if (picture?.src !== src) {
			const image = picture = element("img");
			image.alt = "";
			// Forgotten if it fails, so the next redraw asks again.
			image.addEventListener("error", () => { image.remove(); if (picture === image) picture = null; });
			image.src = src;
		}
		box.append(picture);
	}
	box.append(routeSvg(points, width, height, pad));
	return box;
}

function routeOf(trip: RecentTrip, tracks: readonly SharedTrip[]): { points: LngLat[]; shared: SharedTrip | null } {
	const shared = tracks.find((t) => t.start === trip.start) ?? null;
	if (shared) {
		const points: LngLat[] = [];
		for (let i = 0; i + 2 < shared.track.length; i += 3) points.push([shared.track[i], shared.track[i + 1]]);
		if (points.length >= 2) return { points, shared };
	}
	return { points: trip.from && trip.to ? [trip.from, trip.to] : [], shared: null };
}

export interface TripActions {
	replay: (trip: SharedTrip) => void;
	goTo: (name: string, coords: LngLat) => void;
	/** How the trip is marked for the trip log. `setTag` resolves false if it could not be saved. */
	tagOf: (trip: RecentTrip) => "business" | "personal" | undefined;
	setTag: (trip: RecentTrip, tag: "business" | "personal" | null) => Promise<boolean>;
	/** About what the trip's fuel cost, or null while the logbook cannot say. */
	fuelCost: (metres: number) => number | null;
	/** For the map behind a trip's line; empty until it has been fetched. */
	mapToken: () => string;
}

/** One trip as a row: its line, where it went, when and how far. */
export function tripRow(trip: RecentTrip, tracks: readonly SharedTrip[], open: (trip: RecentTrip) => void) {
	const button = element("button", undefined, "trip");
	button.type = "button";
	const text = element("div");
	const detail = [time(trip.start), minutes(trip.movingS), trip.score === null ? "" : `score ${trip.score}`].filter(Boolean).join(" · ");
	text.append(element("span", tripTitle(trip)), element("small", detail));
	button.append(routeSvg(routeOf(trip, tracks).points, 44, 44), text, element("b", km(trip.distanceM)));
	button.addEventListener("click", () => open(trip));
	return button;
}

/** Trips grouped by day, newest first. */
export function tripList(trips: readonly RecentTrip[], tracks: readonly SharedTrip[], open: (trip: RecentTrip) => void): Node[] {
	if (!trips.length) return [element("p", "Your drives show up here a minute or so after the car is next online.", "muted")];
	const out: Node[] = [];
	let day = "";
	let group: HTMLElement | null = null;
	for (const trip of trips) {
		if (dayKey(trip.start) !== day) {
			day = dayKey(trip.start);
			out.push(element("h2", dayName(trip.start)));
			group = element("article", undefined, "trips");
			out.push(group);
		}
		group!.append(tripRow(trip, tracks, open));
	}
	if (!trips.some((trip) => trip.fromName || trip.toName)) out.push(element("p", "Place names appear once the car has been online for a few minutes with the latest update.", "muted"));
	return out;
}

/** A trip's own page. */
export function tripDetail(trip: RecentTrip, tracks: readonly SharedTrip[], actions: TripActions, back: () => void): Node[] {
	const header = element("header", undefined, "detail");
	const backButton = element("button", "Trips", "back chip");
	backButton.type = "button";
	backButton.addEventListener("click", back);
	header.append(backButton, element("strong", tripTitle(trip)), element("small", `${dayName(trip.start)} · ${time(trip.start)} to ${time(trip.end)}`));

	const { points, shared } = routeOf(trip, tracks);
	const map = element("article", undefined, "route-card");
	map.append(routeCard(points, actions.mapToken()));
	if (!shared) map.append(element("small", "The roads taken show for the latest 30 trips, with Share trip routes with phone turned on in the car's Settings, then Phone.", "muted"));

	const tiles = element("div", undefined, "tiles");
	for (const [value, label] of [[(trip.distanceM / 1000).toFixed(1), "km"], [String(Math.max(1, Math.round(trip.movingS / 60))), "min moving"], [trip.score === null ? "–" : String(trip.score), "score"]]) {
		const tile = element("div");
		tile.append(element("strong", value), element("small", label));
		tiles.append(tile);
	}

	const facts = element("ul", undefined, "list");
	const fact = (label: string, value: string, tone = "") => { const row = element("li", undefined, tone); row.append(element("span", label), element("b", value)); facts.append(row); };
	if (trip.raceDeltaS !== null && trip.raceDeltaS !== undefined) fact(trip.raceDeltaS < 0 ? "Beat your ghost" : trip.raceDeltaS > 0 ? "Your ghost won" : "Dead level with your ghost", `${trip.raceDeltaS < 0 ? "−" : "+"}${Math.abs(Math.round(trip.raceDeltaS))} s`, trip.raceDeltaS < 0 ? "good" : "");
	const cost = actions.fuelCost(trip.distanceM);
	if (cost !== null) fact("Fuel, about", `$${cost.toFixed(2)}`);
	if (trip.maxSpeed !== undefined) fact("Top speed", `${Math.round(trip.maxSpeed * 3.6)} km/h`);
	if (trip.hardBrakes !== undefined) {
		fact("Hard brakes", String(trip.hardBrakes));
		fact("Hard starts", String(trip.hardAccels));
		fact("Sharp corners", String(trip.hardCorners));
	}
	const card = element("article");
	card.append(tiles, facts);

	const purpose = element("article"), choices = element("div", undefined, "chips parts"), note = element("small", "", "muted");
	note.setAttribute("role", "status");
	for (const [value, label] of [["business", "Business"], ["personal", "Personal"]] as const) {
		const button = element("button", label, "chip");
		button.type = "button";
		button.setAttribute("aria-pressed", String(actions.tagOf(trip) === value));
		button.addEventListener("click", async () => {
			button.disabled = true;
			const saved = await actions.setTag(trip, actions.tagOf(trip) === value ? null : value);
			button.disabled = false;
			note.textContent = saved ? "" : "Could not save that. Check your internet and try again.";
			for (const other of choices.querySelectorAll("button")) other.setAttribute("aria-pressed", String(actions.tagOf(trip) === other.dataset.tag));
		});
		button.dataset.tag = value;
		choices.append(button);
	}
	purpose.append(element("h2", "Trip log"), choices, note);

	const buttons = element("div", undefined, "actions");
	if (shared) {
		const replay = element("button", "Replay on the map", "wide");
		replay.type = "button";
		replay.addEventListener("click", () => actions.replay(shared));
		buttons.append(replay);
	}
	if (trip.to) {
		const to = placeLabel(trip.toName);
		const again = element("button", to ? `Go to ${to} again` : "Go here again", "primary wide");
		again.type = "button";
		again.addEventListener("click", () => actions.goTo(to ?? "Where this trip ended", trip.to));
		buttons.append(again);
	}
	return [header, map, card, purpose, buttons];
}

/** Where the car goes most. */
export function placesList(places: readonly PlaceVisit[] | undefined, goTo: TripActions["goTo"]): Node[] {
	if (!places?.length) return [element("p", "Places you drive to more than once show up here.", "muted")];
	const card = element("article", undefined, "trips");
	for (const place of places) {
		const button = element("button", undefined, "trip");
		button.type = "button";
		const text = element("div");
		text.append(element("span", placeLabel(place.name) ?? place.name), element("small", `Latest ${dayName(place.lastAt)} · usually ${minutes(place.typicalS)} to get there`));
		button.append(text, element("b", `${place.visits}×`));
		button.addEventListener("click", () => goTo(placeLabel(place.name) ?? place.name, [place.lng, place.lat]));
		card.append(button);
	}
	return [element("p", "Tap a place to send the car there.", "muted"), card];
}
