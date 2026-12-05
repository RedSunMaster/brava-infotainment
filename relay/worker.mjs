/**
 * Brava relay: holds the one destination a phone has sent to a car until the car collects it, and the car's latest stats
 * for the phone to show.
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
 *   DELETE /car                  removes everything kept for this code (the car does this when unpairing)
 *   PUT    /fog                  { "data" } the explored map, gzipped and in base64, replacing the last one
 *   GET    /fog                  { "fog": {...} | null, "updated": ms | null }
 *   GET    /config               { "mapboxToken" } for the web app; no code needed
 */
export const MAX_STATS = 40000;
// Under the database's limit for one row.
export const MAX_FOG = 1500000;
export const EXPIRY_MS = 24 * 60 * 60 * 1000;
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
	return { name, lat, lng };
}

function readLocation(body) {
	const { lat, lng, heading } = body;
	if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
	return { lat, lng, heading: Number.isFinite(heading) ? heading : 0 };
}

const readFog = ({ data }) => typeof data === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? { data } : null;

/** The car's stats, location and explored map: only the latest of each is kept. `name` is the table, and the key in the reply. */
async function latest(request, env, car, now, name, read, max = MAX_STATS) {
	if (request.method === "PUT") {
		const text = await request.text();
		let value = null;
		try {
			const body = JSON.parse(text);
			if (text.length <= max && body && typeof body === "object" && !Array.isArray(body)) value = read(body);
		} catch { /* Not JSON. */ }
		if (!value) return reply({ error: `bad ${name}` }, 400);
		await env.DB.prepare(`INSERT OR REPLACE INTO ${name} (car, body, updated) VALUES (?, ?, ?)`).bind(car, JSON.stringify(value), now).run();
		return reply({});
	}
	if (request.method !== "GET") return reply({ error: "method not allowed" }, 405);
	const row = await env.DB.prepare(`SELECT body, updated FROM ${name} WHERE car = ?`).bind(car).first();
	return reply({ [name]: row ? JSON.parse(row.body) : null, updated: row?.updated ?? null });
}

export async function handle(request, env, now = Date.now()) {
	const url = new URL(request.url);
	// The web app's map token. It is public by nature; restrict it to the web app's address in Mapbox.
	if (url.pathname === "/config" && request.method === "GET") return reply({ mapboxToken: env.MAPBOX_WEB_TOKEN ?? null });
	if (!["/destination", "/stats", "/location", "/fog", "/car"].includes(url.pathname)) return reply({ error: "not found" }, 404);
	const car = await carKey(request);
	if (!car) return reply({ error: "bad pairing code" }, 401);
	if (url.pathname === "/car") {
		if (request.method !== "DELETE") return reply({ error: "method not allowed" }, 405);
		for (const table of ["destinations", "stats", "location", "fog"]) await env.DB.prepare(`DELETE FROM ${table} WHERE car = ?`).bind(car).run();
		return reply({});
	}
	if (url.pathname === "/stats") return latest(request, env, car, now, "stats", (body) => body);
	if (url.pathname === "/fog") return latest(request, env, car, now, "fog", readFog, MAX_FOG);
	if (url.pathname === "/location") return latest(request, env, car, now, "location", readLocation);

	if (request.method === "PUT") {
		const text = await request.text();
		let destination = null;
		try { if (text.length <= 2000) destination = readDestination(JSON.parse(text)); } catch { /* Not JSON. */ }
		if (!destination) return reply({ error: "bad destination" }, 400);
		const id = crypto.randomUUID();
		await env.DB.prepare("DELETE FROM destinations WHERE created <= ?").bind(now - EXPIRY_MS).run();
		await env.DB.prepare("INSERT OR REPLACE INTO destinations (car, id, name, lat, lng, created) VALUES (?, ?, ?, ?, ?, ?)")
			.bind(car, id, destination.name, destination.lat, destination.lng, now).run();
		return reply({ id });
	}
	if (request.method === "GET") {
		const row = await env.DB.prepare("SELECT id, name, lat, lng, created FROM destinations WHERE car = ? AND created > ?").bind(car, now - EXPIRY_MS).first();
		return reply({ destination: row ?? null });
	}
	if (request.method === "DELETE") {
		await env.DB.prepare("DELETE FROM destinations WHERE car = ? AND id = ?").bind(car, url.searchParams.get("id") ?? "").run();
		return reply({});
	}
	return reply({ error: "method not allowed" }, 405);
}

export default { fetch: (request, env) => handle(request, env) };
