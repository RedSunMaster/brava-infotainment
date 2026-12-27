/**
 * Brava relay: holds the one destination a phone has sent to a car until the car collects it, and the car's latest stats
 * for the phone to show.
 *
 * A destination may carry "stops" to pass through first. The other exchanges are described in extras.mjs.
 *
 * Signing Spotify in from a phone and Passenger DJ are described in guests.mjs.
 *
 * There are no accounts. The car makes a random pairing code, the phone is given the same code, and both send it as
 * "Authorization: Bearer <code>". Only a hash of it is stored.
 *
 *   PUT    /destination          { "name", "lat", "lng" }   replaces any waiting destination
 *   GET    /destination          { "destination": {...} | null }
 *   DELETE /destination?id=...   removes it, only if it is still that one
 *   PUT    /stats                the car's stats (JSON), replacing the last ones
 *   GET    /stats                { "stats": {...} | null, "updated": ms | null }
 *   PUT    /location             { "lat", "lng", "heading" } where the car is, replacing the last one
 *   GET    /location             { "location": {...} | null, "updated": ms | null }
 *   DELETE /car                  removes everything kept for this code (the car does this when unpairing), and ends the code:
 *                                any later request with it is answered 410 { "error": "unpaired" }
 *   PUT    /fog                  { "data" } the explored map, gzipped and in base64, replacing the last one
 *   GET    /fog                  { "fog": {...} | null, "updated": ms | null }
 *   GET    /config               { "mapboxToken" } for the web app; no code needed
 */
import { docStatement, extras, news, notify, point, readDoc, resolve, shared, writeDoc } from "./extras.mjs";
import { droveOn, summarise, sweep } from "./notices.mjs";
import { clearGuests, guests } from "./guests.mjs";

export const MAX_STATS = 40000;
// Under the database's limit for one row.
export const MAX_FOG = 1500000;
// Long enough to plan a drive the day or the week before.
export const EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_STOPS = 8;
/** The `docs` row left behind for a code the car has ended. */
const UNPAIRED = "unpaired";
const CODE = /^[0-9A-HJKMNP-TV-Z]{16}$/;

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function carKey(request) {
	const code = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").replace(/[\s-]/g, "").toUpperCase();
	if (!CODE.test(code)) return null;
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
	return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readDestination(body) {
	const name = typeof body?.name === "string" ? body.name.trim().slice(0, 200) : "";
	const { lat, lng } = body ?? {};
	if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
	const stops = body.stops ?? [];
	if (!Array.isArray(stops) || stops.length > MAX_STOPS || !stops.every((stop) => point(stop) && typeof stop.name === "string")) return null;
	return { name, lat, lng, stops: stops.map((stop) => ({ name: stop.name.slice(0, 200), lat: stop.lat, lng: stop.lng })) };
}

function readLocation(body) {
	const { lat, lng, heading } = body;
	if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
	return { lat, lng, heading: Number.isFinite(heading) ? heading : 0 };
}

const readFog = ({ data }) => typeof data === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? { data } : null;

/** The car's stats, location and explored map: only the latest of each is kept. `name` is the table, and the key in the reply. */
async function latest(request, env, car, now, later, name, read, max = MAX_STATS) {
	if (request.method === "PUT") {
		const text = await request.text();
		let value = null;
		try {
			const body = JSON.parse(text);
			if (text.length <= max && body && typeof body === "object" && !Array.isArray(body)) value = read(body);
		} catch { /* Not JSON. */ }
		if (!value) return reply({ error: `bad ${name}` }, 400);
		const before = await env.DB.prepare(`SELECT body, updated FROM ${name} WHERE car = ?`).bind(car).first();
		await env.DB.prepare(`INSERT OR REPLACE INTO ${name} (car, body, updated) VALUES (?, ?, ?)`).bind(car, JSON.stringify(value), now).run();
		const message = news(name, before && { value: JSON.parse(before.body), updated: before.updated }, value, now);
		if (message) later((async () => {
			if (name === "location" && await droveOn(env, car, before, value, now)) return;
			await notify(env, car, message, now);
		})());
		if (name === "stats") later(summarise(env, car, value, now));
		return reply({});
	}
	if (request.method !== "GET") return reply({ error: "method not allowed" }, 405);
	const row = await env.DB.prepare(`SELECT body, updated FROM ${name} WHERE car = ?`).bind(car).first();
	return reply({ [name]: row ? JSON.parse(row.body) : null, updated: row?.updated ?? null });
}

/** `later` is given work that need not hold up the reply. */
export async function handle(request, env, now = Date.now(), later = (work) => void work.catch(() => {})) {
	const url = new URL(request.url);
	// The web app's map token. It is public by nature; restrict it to the web app's address in Mapbox.
	if (url.pathname === "/config" && request.method === "GET") return reply({ mapboxToken: env.MAPBOX_WEB_TOKEN ?? null, pushKey: env.VAPID_PRIVATE ? env.VAPID_PUBLIC ?? null : null });
	if (url.pathname === "/shared") return shared(request, env, now, reply);
	const open = await guests(request, env, now, reply, url);
	if (open) return open;
	const car = await carKey(request);
	if (!car) return reply({ error: "bad pairing code" }, 401);
	if (url.pathname === "/car") {
		if (request.method !== "DELETE") return reply({ error: "method not allowed" }, 405);
		// All of it or none (a batch is one transaction): once the code has ended the car forgets it, and nobody could remove the rest.
		await env.DB.batch([
			docStatement(env, car, UNPAIRED, {}, now),
			...["destinations", "stats", "location", "fog", "watches"].map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE car = ?`).bind(car)),
			env.DB.prepare("DELETE FROM docs WHERE car = ? AND kind <> ?").bind(car, UNPAIRED),
		]);
		return reply({});
	}
	// Otherwise a phone still on the old code would go on sending to a car that no longer listens.
	if (await readDoc(env, car, UNPAIRED)) return reply({ error: "unpaired" }, 410);
	if (url.pathname === "/stats") return latest(request, env, car, now, later, "stats", (body) => body);
	if (url.pathname === "/fog") return latest(request, env, car, now, later, "fog", readFog, MAX_FOG);
	if (url.pathname === "/location") return latest(request, env, car, now, later, "location", readLocation);
	if (url.pathname === "/resolve" && request.method === "GET") return resolve(url, env, reply);
	if (url.pathname !== "/destination") return (await extras(request, env, car, now, reply, url)) ?? reply({ error: "not found" }, 404);

	if (request.method === "PUT") {
		const text = await request.text();
		let destination = null;
		try { if (text.length <= 4000) destination = readDestination(JSON.parse(text)); } catch { /* Not JSON. */ }
		if (!destination) return reply({ error: "bad destination" }, 400);
		const id = crypto.randomUUID();
		await env.DB.prepare("DELETE FROM destinations WHERE created <= ?").bind(now - EXPIRY_MS).run();
		await env.DB.prepare("INSERT OR REPLACE INTO destinations (car, id, name, lat, lng, created) VALUES (?, ?, ?, ?, ?, ?)")
			.bind(car, id, destination.name, destination.lat, destination.lng, now).run();
			await writeDoc(env, car, "stops", { id, stops: destination.stops }, now);
		return reply({ id });
	}
	if (request.method === "GET") {
		const row = await env.DB.prepare("SELECT id, name, lat, lng, created FROM destinations WHERE car = ? AND created > ?").bind(car, now - EXPIRY_MS).first();
		const via = row ? await readDoc(env, car, "stops") : null;
		return reply({ destination: row ? { ...row, stops: via?.id === row.id ? via.stops : [] } : null });
	}
	if (request.method === "DELETE") {
		const id = url.searchParams.get("id") ?? "";
		const collected = await env.DB.prepare("SELECT name FROM destinations WHERE car = ? AND id = ?").bind(car, id).first();
		await env.DB.prepare("DELETE FROM destinations WHERE car = ? AND id = ?").bind(car, id).run();
		if (collected) later(notify(env, car, { title: "The car has it", body: collected.name, tag: "destination" }, now));
		return reply({});
	}
	return reply({ error: "method not allowed" }, 405);
}

export default {
	fetch: (request, env, context) => handle(request, env, Date.now(), (work) => context.waitUntil(work.catch(() => {}))),
	// The notifications that are about time passing rather than the car reporting (see notices.mjs).
	scheduled: (event, env, context) => context.waitUntil(Promise.all([sweep(env, Date.now()), clearGuests(env, Date.now())])),
};
