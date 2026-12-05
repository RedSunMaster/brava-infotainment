/** The cards added to the Trips and Settings pages: leaderboard, trip replay, music and notifications. */
import mapboxgl from "mapbox-gl";
import { element } from "./stats";
import type { Api } from "./api";
import type { Driver } from "../src/lib/phoneSync";

export function leaderboard(drivers: readonly Driver[]): Node[] {
	// Empty unless the car is sharing it.
	if (drivers.length < 2) return [];
	const card = element("article");
	card.append(element("h2", "Leaderboard"));
	const boards: [string, (d: Driver) => number | null, (value: number) => string][] = [
		["Distance this week", (d) => d.weekM, (v) => `${(v / 1000).toFixed(1)} km`],
		["Smoothness this week", (d) => d.weekScore, (v) => String(v)],
		["Day streak", (d) => d.streakDays, (v) => `${v} days`],
		["Pac-Man score", (d) => d.pacman, (v) => v.toLocaleString("en-NZ")],
	];
	for (const [title, read, format] of boards) {
		const ranked = drivers.flatMap((d) => { const value = read(d); return value === null ? [] : [{ name: d.name, value }]; }).sort((a, b) => b.value - a.value);
		if (!ranked.length) continue;
		const list = element("ol", undefined, "board");
		for (const item of ranked) {
			const row = element("li");
			row.append(element("span", item.name), element("b", format(item.value)));
			list.append(row);
		}
		card.append(element("h3", title), list);
	}
	return [card];
}

export interface SharedTrip { start: number; distanceM: number; track: number[] }

export function tripList(trips: readonly SharedTrip[], play: (trip: SharedTrip) => void): Node[] {
	const card = element("article");
	card.append(element("h2", "Replay a trip"));
	if (!trips.length) card.append(element("p", "To see routes here, turn on Share trip routes with phone in the car's Settings, then Phone.", "muted"));
	for (const trip of trips) {
		const button = element("button", `${new Date(trip.start).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" })} · ${(trip.distanceM / 1000).toFixed(1)} km`, "wide");
		button.addEventListener("click", () => play(trip));
		card.append(button);
	}
	return [card];
}

const REPLAY_MS = 12000;
let stop: () => void = () => {};

/** Draws a trip and drives a dot along it, in proportion to the time it took. */
export function replay(map: mapboxgl.Map, trip: SharedTrip, ended: () => void) {
	stop();
	const points: [number, number, number][] = [];
	for (let i = 0; i + 2 < trip.track.length; i += 3) points.push([trip.track[i], trip.track[i + 1], trip.track[i + 2]]);
	if (points.length < 2) { ended(); return; }
	const line = points.map(([lng, lat]) => [lng, lat] as [number, number]);
	map.addSource("replay", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line } } });
	map.addLayer({ id: "replay", type: "line", source: "replay", slot: "top", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffa032", "line-width": 5, "line-emissive-strength": 1 } });
	const dot = new mapboxgl.Marker({ color: "#8fd68a" }).setLngLat(line[0]).addTo(map);
	map.fitBounds(line.reduce((box, at) => box.extend(at), new mapboxgl.LngLatBounds(line[0], line[0])), { padding: 48 });
	const total = points[points.length - 1][2] || 1;
	let began = 0, frame = 0;
	const step = (now: number) => {
		began ||= now;
		const at = Math.min(1, (now - began) / REPLAY_MS) * total;
		const found = points.findIndex((p) => p[2] >= at);
		const next = found < 0 ? points.length - 1 : Math.max(1, found);
		const a = points[next - 1], b = points[next], share = Math.max(0, Math.min(1, (at - a[2]) / (b[2] - a[2] || 1)));
		dot.setLngLat([a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]);
		if (at < total) frame = requestAnimationFrame(step);
	};
	frame = requestAnimationFrame(step);
	stop = () => {
		cancelAnimationFrame(frame);
		dot.remove();
		if (map.getLayer("replay")) map.removeLayer("replay");
		if (map.getSource("replay")) map.removeSource("replay");
		stop = () => {};
		ended();
	};
}
export const stopReplay = () => stop();

interface Source { kind: string; id: string; name: string }
const key = (source: Source) => `${source.kind}:${source.id}`;

export function music(api: Api) {
	const card = element("article");
	async function load(note = "") {
		try {
			const [library, requests] = await Promise.all(["/music-library", "/music-requests"].map(async (path) => {
				const response = await api(path);
				if (!response.ok) throw new Error();
				return ((await response.json()) as { value: { items: Source[]; done?: Source[] } | null }).value;
			}));
			const wanted = requests?.items ?? [], done = new Set((library?.done ?? []).map(key)), queued = new Set(wanted.map(key));
			const body: Node[] = [element("h2", "Music for the car")];
			if (!library?.items.length) body.push(element("p", "In the car, open Settings, then Phone, and turn on music downloads. Spotify must be connected there.", "muted"));
			else {
				body.push(element("p", note || "Pick what the car should download next time it is on its chosen Wi-Fi.", "muted"));
				const list = element("ul", undefined, "list scroll");
				for (const item of library.items) {
					const row = element("li"), text = element("div"), button = element("button", queued.has(key(item)) ? "Cancel" : done.has(key(item)) ? "Update" : "Download", "chip");
					text.append(element("span", item.name), element("small", queued.has(key(item)) ? "Waiting for the car" : done.has(key(item)) ? "On the car" : item.kind === "album" ? "Album" : "Playlist"));
					button.addEventListener("click", async () => {
						button.disabled = true;
						if (!queued.has(key(item)) && wanted.length >= 20) { void load("The car can have 20 waiting at once."); return; }
						const items = queued.has(key(item)) ? wanted.filter((other) => key(other) !== key(item)) : [...wanted, item];
						const ok = await api("/music-requests", { method: "PUT", body: JSON.stringify({ items }) }).then((r) => r.ok, () => false);
						void load(ok ? "" : "Could not save that. Try again.");
					});
					row.append(text, button);
					list.append(row);
				}
				body.push(list);
			}
			card.replaceChildren(...body);
		} catch {
			card.replaceChildren(element("h2", "Music for the car"), element("p", "Could not load. Check your internet.", "muted"));
		}
	}
	return { card, load: () => load() };
}

const bytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function subscription() {
	return supported() ? (await navigator.serviceWorker.ready).pushManager.getSubscription() : null;
}

export async function stopNotifications(api: Api) {
	const current = await subscription();
	if (!current) return;
	await api("/push", { method: "DELETE", body: JSON.stringify(current) }).catch((): void => undefined);
	await current.unsubscribe();
}

export function notifications(api: Api) {
	const card = element("article");
	async function load(problem = "") {
		const body: Node[] = [element("h2", "Notifications")];
		const pushKey = ((await fetch("/config").then((r) => r.json()).catch(() => ({}))) as { pushKey?: string | null }).pushKey;
		if (!supported()) body.push(element("p", "This browser can't show notifications. On an iPhone, install the app to the home screen first.", "muted"));
		else if (!pushKey) body.push(element("p", "Notifications are not set up on the server yet.", "muted"));
		else {
			const on = !!(await subscription()) && Notification.permission === "granted";
			const button = element("button", on ? "Turn off notifications" : "Turn on notifications", on ? "wide" : "primary wide");
			button.addEventListener("click", async () => {
				button.disabled = true;
				try {
					if (on) await stopNotifications(api);
					else {
						if (await Notification.requestPermission() !== "granted") { void load("Notifications are blocked for this app in the phone's settings."); return; }
						const made = await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(pushKey) });
						if (!(await api("/push", { method: "PUT", body: JSON.stringify(made) })).ok) { await made.unsubscribe(); throw new Error(); }
					}
					void load();
				} catch { void load("Could not change notifications. Try again."); }
			});
			body.push(element("p", "When the car collects a destination, starts reporting again, or your driving streak grows.", "muted"), button);
		}
		if (problem) body.push(element("p", problem, "muted"));
		card.replaceChildren(...body);
	}
	return { card, load: () => load() };
}
