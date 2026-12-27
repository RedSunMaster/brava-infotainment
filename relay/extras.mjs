/**
 * The relay's other exchanges between car and phone. Each is one JSON document per car (the `docs` table); only the latest
 * is kept.
 *
 *   /places          GET, PUT, DELETE   car → phone: saved places and favourites, only when the driver turns that on
 *   /place-edits     GET, PUT   phone → car: changes to those places; the car removes each with DELETE ?id=
 *   /history         GET, PUT   car → phone: summaries of older trips, for the trip list and trip log, and when the oldest
 *                               one the car keeps started ("oldest")
 *   /music-library   GET, PUT   car → phone: playlists and albums that can be downloaded
 *   /music-requests  GET, PUT   phone → car: the ones to download; the car removes each with DELETE ?id=
 *   /tracks          GET, PUT, DELETE   car → phone: recent trip routes, only when the driver turns that on
 *   /logbook         GET, PUT   the phone's own: fuel, servicing and reminders. PUT ?basedOn=<the "updated" of the book it
 *                               was made from, 0 for none> is answered 409 { "error": "stale" } if it has changed since
 *   /trip            PUT        car → whoever is watching: destination and arrival time
 *   /watch           GET, POST, DELETE   a temporary link that shows the car's position and arrival time
 *   /shared          GET        what such a link shows; needs its token, not the pairing code
 *   /push            PUT, DELETE   this phone's notification subscription
 */
import { push, readSubscription } from "./push.mjs";

export const WATCH_MS = 4 * 60 * 60 * 1000;
/** A position older than this is from an earlier drive. */
const DRIVING_GAP_MS = 20 * 60 * 1000;
const MAX_SUBSCRIPTIONS = 5;

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value, max = 200) => typeof value === "string" ? value.trim().slice(0, max) : "";
export const point = (item) => Number.isFinite(item?.lat) && Number.isFinite(item?.lng) && Math.abs(item.lat) <= 90 && Math.abs(item.lng) <= 180;
const list = (value, max, each) => Array.isArray(value) ? value.slice(0, max).map(each).filter(Boolean) : null;
const source = (item) => ["playlist", "album", "liked"].includes(item?.kind) && /^[A-Za-z0-9]{0,40}$/.test(item.id ?? "") && text(item.name)
	? { kind: item.kind, id: item.id, name: text(item.name) } : null;

const PLACE_OPS = ["home", "work", "favourite", "remove"];
const placeEdit = (item) => {
	if (!PLACE_OPS.includes(item?.op) || !text(item.id, 40)) return null;
	const edit = { id: text(item.id, 40), op: item.op, profile: text(item.profile, 40) };
	if (item.op === "remove") return text(item.target, 40) ? { ...edit, target: text(item.target, 40) } : null;
	return point(item) && text(item.name) ? { ...edit, name: text(item.name), lat: item.lat, lng: item.lng } : null;
};
const tripSummary = (t) => Number.isFinite(t?.start) && Number.isFinite(t.end) && Number.isFinite(t.distanceM)
	? { start: t.start, end: t.end, distanceM: t.distanceM, movingS: Number(t.movingS) || 0, score: Number.isFinite(t.score) ? t.score : null, fromName: text(t.fromName, 80) || null, toName: text(t.toName, 80) || null } : null;
const tags = (value) => isObject(value) ? Object.fromEntries(Object.entries(value).filter(([start, tag]) => /^\d{1,15}$/.test(start) && (tag === "business" || tag === "personal")).slice(-1000)) : {};

const DOCS = {
	places: { max: 20000, read: ({ places }) => { const out = list(places, 40, (p) => point(p) && text(p.name) ? { id: text(p.id, 40), label: text(p.label, 40), name: text(p.name), lat: p.lat, lng: p.lng, marker: text(p.marker, 8) } : null); return out && { places: out }; } },
	"place-edits": { max: 10000, read: ({ items }) => { const out = list(items, 20, placeEdit); return out && { items: out }; } },
	history: { max: 150000, read: ({ trips, oldest }) => { const out = list(trips, 1000, tripSummary); return out && { trips: out, ...(Number.isFinite(oldest) ? { oldest } : {}) }; } },
	"music-library": { max: 60000, read: ({ items, done }) => { const out = list(items, 200, source); return out && { items: out, done: list(done, 200, source) ?? [] }; } },
	"music-requests": { max: 10000, read: ({ items }) => { const out = list(items, 20, source); return out && { items: out }; } },
	tracks: { max: 400000, read: ({ trips }) => { const out = list(trips, 30, (t) => Number.isFinite(t?.start) && Array.isArray(t.track) && t.track.length % 3 === 0 && t.track.every(Number.isFinite) ? { start: t.start, distanceM: Number(t.distanceM) || 0, track: t.track } : null); return out && { trips: out }; } },
	logbook: { max: 90000, read: (body) => Array.isArray(body.entries) && body.entries.length <= 500 && isObject(body.reminders) ? { entries: body.entries, reminders: body.reminders, odometer: isObject(body.odometer) ? body.odometer : null, tags: tags(body.tags) } : null },
	trip: { max: 1000, read: ({ destination, etaMs }) => ({ destination: text(destination), etaMs: Number.isFinite(etaMs) ? etaMs : null }) },
};

const row = (env, car, kind) => env.DB.prepare("SELECT body, updated FROM docs WHERE car = ? AND kind = ?").bind(car, kind).first();
export const readDoc = async (env, car, kind) => { const found = await row(env, car, kind); return found ? JSON.parse(found.body) : null; };
export const docStatement = (env, car, kind, value, now) => env.DB.prepare("INSERT OR REPLACE INTO docs (car, kind, body, updated) VALUES (?, ?, ?, ?)").bind(car, kind, JSON.stringify(value), now);
export const writeDoc = (env, car, kind, value, now) => docStatement(env, car, kind, value, now).run();
/**
 * Saves the logbook, and returns when it was saved. With `basedOn` it is one step, so of two phones saving at once only one
 * can win; null means the book has changed since that one was read. Each save is later than the last, so no two look alike.
 */
async function writeLogbook(env, car, value, basedOn, now) {
	const current = "COALESCE((SELECT updated FROM docs WHERE car = ? AND kind = 'logbook'), 0)";
	const saved = await env.DB.prepare(`INSERT INTO docs (car, kind, body, updated) SELECT ?, 'logbook', ?, MAX(?, ${current} + 1) WHERE ? IS NULL OR ${current} = ?
		ON CONFLICT (car, kind) DO UPDATE SET body = excluded.body, updated = excluded.updated RETURNING updated`)
		.bind(car, JSON.stringify(value), now, car, basedOn, car, basedOn).first();
	return saved?.updated ?? null;
}
const removeDoc = (env, car, kind) => env.DB.prepare("DELETE FROM docs WHERE car = ? AND kind = ?").bind(car, kind).run();

async function readJson(request, max) {
	const body = await request.text();
	if (body.length > max) return null;
	try { const value = JSON.parse(body); return isObject(value) ? value : null; } catch { return null; }
}

/** Tells every subscribed phone, and forgets subscriptions that no longer exist. Never fails the request that caused it. */
export async function notify(env, car, message, now) {
	if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return;
	const subscriptions = (await readDoc(env, car, "push"))?.subscriptions ?? [];
	const kept = [];
	for (const subscription of subscriptions) {
		try { if (await push(env, subscription, message, now)) kept.push(subscription); }
		catch { kept.push(subscription); }
	}
	if (kept.length !== subscriptions.length) await writeDoc(env, car, "push", { subscriptions: kept }, now);
}

/** What has changed that is worth a notification, as the car's stats and position arrive. */
export function news(kind, before, after, now) {
	if (kind === "location" && before && now - before.updated >= DRIVING_GAP_MS) return { title: "Your car is on", body: "It has started reporting its position again.", tag: "driving" };
	const days = (stats) => stats?.streaks?.days;
	if (kind === "stats" && before && before.value.profile === after.profile && days(after) > days(before.value) && days(after) >= 2) return { title: "New streak", body: `${days(after)} days of driving in a row.`, tag: "streak" };
	return null;
}

const hash = async (value) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** The page a watch link opens. */
export async function shared(request, env, now, reply) {
	const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
	if (request.method !== "GET" || !/^[a-f0-9]{32}$/.test(token)) return reply({ error: "not found" }, 404);
	const found = await env.DB.prepare("SELECT car, expires FROM watches WHERE token = ? AND expires > ?").bind(await hash(token), now).first();
	if (!found) return reply({ error: "This link has ended." }, 410);
	const [location, trip] = await Promise.all([
		env.DB.prepare("SELECT body, updated FROM location WHERE car = ?").bind(found.car).first(),
		row(env, found.car, "trip"),
	]);
	return reply({
		location: location ? JSON.parse(location.body) : null,
		updated: location?.updated ?? null,
		// An arrival time the car has stopped refreshing would mislead.
		trip: trip && now - trip.updated < 5 * 60 * 1000 ? JSON.parse(trip.body) : null,
		expires: found.expires,
	});
}

/** Everything below needs the pairing code; `car` is its hash. Returns null for a path that is not one of these. */
export async function extras(request, env, car, now, reply, url) {
	const name = url.pathname.slice(1);
	const method = request.method;
	const refused = () => reply({ error: "method not allowed" }, 405);

	if (name === "watch") {
		const active = () => env.DB.prepare("SELECT expires FROM watches WHERE car = ? AND expires > ?").bind(car, now).first();
		if (method === "GET") return reply({ expires: (await active())?.expires ?? null });
		if (method !== "POST" && method !== "DELETE") return refused();
		// One link at a time: making a new one, or stopping, ends the old.
		await env.DB.prepare("DELETE FROM watches WHERE car = ? OR expires <= ?").bind(car, now).run();
		await removeDoc(env, car, "trip");
		if (method === "DELETE") return reply({});
		const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
		await env.DB.prepare("INSERT INTO watches (token, car, expires) VALUES (?, ?, ?)").bind(await hash(token), car, now + WATCH_MS).run();
		return reply({ token, expires: now + WATCH_MS });
	}

	if (name === "push") {
		if (method !== "PUT" && method !== "DELETE") return refused();
		const subscription = readSubscription(await readJson(request, 3000));
		if (!subscription) return reply({ error: "bad subscription" }, 400);
		const others = ((await readDoc(env, car, "push"))?.subscriptions ?? []).filter((item) => item.endpoint !== subscription.endpoint);
		await writeDoc(env, car, "push", { subscriptions: (method === "PUT" ? [...others, subscription] : others).slice(-MAX_SUBSCRIPTIONS) }, now);
		return reply({});
	}

	if (!Object.hasOwn(DOCS, name)) return null;
	const { max, read } = DOCS[name];
	if (method === "GET") {
		const found = await row(env, car, name);
		return reply({ value: found ? JSON.parse(found.body) : null, updated: found?.updated ?? null });
	}
	if (method === "PUT") {
		const body = await readJson(request, max);
		const value = body && read(body);
		if (!value) return reply({ error: `bad ${name}` }, 400);
		if (name === "logbook") {
			// A phone that has not been updated does not say what its book was based on, and is taken at its word.
			const basedOn = url.searchParams.has("basedOn") ? Number(url.searchParams.get("basedOn")) : null;
			const updated = Number.isNaN(basedOn) ? null : await writeLogbook(env, car, value, basedOn, now);
			return updated === null ? reply({ error: "stale" }, 409) : reply({ updated });
		}
		await writeDoc(env, car, name, value, now);
		return reply({});
	}
	if (method === "DELETE" && (name === "tracks" || name === "places" || name === "history")) { await removeDoc(env, car, name); return reply({}); }
	if (method === "DELETE" && (name === "music-requests" || name === "place-edits")) {
		const id = url.searchParams.get("id") ?? "";
		const key = (item) => name === "place-edits" ? item.id : `${item.kind}:${item.id}`;
		const items = ((await readDoc(env, car, name))?.items ?? []).filter((item) => key(item) !== id);
		await writeDoc(env, car, name, { items }, now);
		return reply({});
	}
	return refused();
}

/** Follows a Google Maps short link far enough to see where it points, so a shared place can be read. */
export async function resolve(url, env, reply) {
	let target = url.searchParams.get("url") ?? "";
	try {
		if (!/^(maps\.app\.goo\.gl|goo\.gl)$/.test(new URL(target).hostname) || !target.startsWith("https://")) return reply({ error: "not a short map link" }, 400);
		const response = await (env.fetch ?? fetch)(target, { redirect: "manual" });
		target = response.headers.get("location") ?? "";
		return /^https:\/\/([\w-]+\.)*google\.(com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})[/?]/.test(target) ? reply({ url: target }) : reply({ error: "could not read the link" }, 502);
	} catch { return reply({ error: "could not read the link" }, 502); }
}
