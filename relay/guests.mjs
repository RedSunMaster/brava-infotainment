/**
 * The exchanges that need no pairing code.
 *
 * Signing a driver's own Spotify account in from their phone:
 *   GET  /spotify/callback?code&state   where Spotify sends the phone; the code is held for a few minutes
 *   GET  /spotify/code                  the car collects it (Bearer <state>). Only the car holds the PKCE verifier.
 *
 * Passenger DJ. The car makes a host key; passengers get a guest token worked out from it, in the QR code.
 *   GET            /dj         the passengers' page
 *   PUT, DELETE    /dj/host    the car (Bearer <host key>): what is playing and answers go up, requests come back
 *   GET, POST      /dj/guest   a passenger (Bearer <guest token>): what is playing, searching and adding
 *
 * Everything is kept in the `docs` table under a hashed key, and removed when stale.
 */
import { DJ_PAGE } from "./dj-page.mjs";

export const CODE_MS = 10 * 60 * 1000;
/** A car that has not been heard from for this long has no signal, or is off. */
export const LIVE_MS = 2 * 60 * 1000;
/** The longest the car runs a session (usePassengerDj.ts). One not heard from for this long is over. */
export const SESSION_MS = 4 * 60 * 60 * 1000;
/** Passengers are told to try again after 30 s, so an older request would be done twice. This leaves time to answer. */
export const ASK_MS = 20 * 1000;
const ANSWER_MS = 5 * 60 * 1000;
export const MAX_PENDING = 30;

const hex = async (value) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), (byte) => byte.toString(16).padStart(2, "0")).join("");
const bearer = (request) => (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
const isKey = (value) => /^[a-f0-9]{32}$/.test(value);
const isId = (value) => typeof value === "string" && /^[a-f0-9]{16}$/.test(value);
const text = (value, max = 200) => typeof value === "string" ? value.trim().slice(0, max) : "";
const songs = (value, max) => (Array.isArray(value) ? value.slice(0, max) : [])
	.map((item) => ({ uri: text(item?.uri, 60), name: text(item?.name), artists: text(item?.artists) })).filter((item) => item.name);

const html = (body, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
const message = (title, detail) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Brava</title><body style="font-family:system-ui;background:#0b0805;color:#f4ede4;padding:48px 24px;text-align:center"><h1>${title}</h1><p>${detail}</p>`;

const get = (env, car, kind) => env.DB.prepare("SELECT body, updated FROM docs WHERE car = ? AND kind = ?").bind(car, kind).first();
const put = (env, car, kind, value, now) => env.DB.prepare("INSERT OR REPLACE INTO docs (car, kind, body, updated) VALUES (?, ?, ?, ?)").bind(car, kind, JSON.stringify(value), now).run();
const drop = (env, car, kind) => env.DB.prepare("DELETE FROM docs WHERE car = ? AND kind = ?").bind(car, kind).run();

/** Removes sign-ins and sessions that were left behind. */
export async function clearGuests(env, now) {
	await env.DB.prepare("DELETE FROM docs WHERE kind = 'spotify' AND updated < ?").bind(now - CODE_MS).run();
	await env.DB.prepare("DELETE FROM docs WHERE kind LIKE 'dj-%' AND updated < ?").bind(now - ANSWER_MS).run();
	await env.DB.prepare("DELETE FROM docs WHERE kind = 'dj' AND updated < ?").bind(now - SESSION_MS).run();
}

async function readJson(request, max) {
	const body = await request.text();
	if (body.length > max) return null;
	try { const value = JSON.parse(body); return value && typeof value === "object" && !Array.isArray(value) ? value : null; } catch { return null; }
}

async function spotify(request, env, now, reply, url) {
	if (url.pathname === "/spotify/callback") {
		const code = url.searchParams.get("code") ?? "", state = url.searchParams.get("state") ?? "";
		if (request.method !== "GET" || !isKey(state) || !/^[\w-]{1,1000}$/.test(code))
			return html(message("Not signed in", "Scan the code on the car to try again."), 400);
		await clearGuests(env, now);
		await put(env, `spotify:${await hex(state)}`, "spotify", { code }, now);
		return html(message("Signed in", "Look at the car: it finishes by itself. You can close this page."));
	}
	const state = bearer(request);
	if (request.method !== "GET" || !isKey(state)) return reply({ error: "not found" }, 404);
	const key = `spotify:${await hex(state)}`;
	const found = await get(env, key, "spotify");
	if (!found || now - found.updated >= CODE_MS) return reply({ code: null });
	await drop(env, key, "spotify");
	return reply(JSON.parse(found.body));
}

async function host(request, env, now, reply) {
	const secret = bearer(request);
	if (!isKey(secret)) return reply({ error: "bad key" }, 401);
	const guest = (await hex(secret)).slice(0, 32);
	const car = `dj:${await hex(guest)}`;
	if (request.method === "DELETE") {
		await env.DB.prepare("DELETE FROM docs WHERE car = ?").bind(car).run();
		return reply({});
	}
	if (request.method !== "PUT") return reply({ error: "method not allowed" }, 405);
	const body = await readJson(request, 60000);
	if (!body) return reply({ error: "bad session" }, 400);
	const playing = body.now && text(body.now.title) ? { title: text(body.now.title), artists: text(body.now.artists) } : null;
	await put(env, car, "dj", { now: playing, added: songs(body.added, 20) }, now);
	for (const answer of Array.isArray(body.answers) ? body.answers.slice(0, MAX_PENDING) : []) {
		if (!isId(answer?.id)) continue;
		await put(env, car, `dj-res:${answer.id}`, { results: songs(answer.results, 10), error: text(answer.error) || null }, now);
		await drop(env, car, `dj-req:${answer.id}`);
	}
	await env.DB.prepare("DELETE FROM docs WHERE car = ? AND kind LIKE 'dj-req:%' AND updated <= ?").bind(car, now - ASK_MS).run();
	const { results } = await env.DB.prepare("SELECT kind, body FROM docs WHERE car = ? AND kind LIKE 'dj-req:%'").bind(car).all();
	return reply({ guest, requests: results.map((row) => ({ id: row.kind.slice("dj-req:".length), ...JSON.parse(row.body) })) });
}

async function passenger(request, env, now, reply, url) {
	const token = bearer(request);
	if (!isKey(token)) return reply({ error: "bad link" }, 401);
	const car = `dj:${await hex(token)}`;
	const session = await get(env, car, "dj");
	if (!session || now - session.updated >= SESSION_MS) return reply({ error: "This session has ended." }, 410);
	// It carries on when the car is back in range, so the page must keep asking.
	if (now - session.updated >= LIVE_MS) return reply({ error: "The car isn't answering. It may have no signal." }, 503);
	if (request.method === "GET") {
		const answers = {};
		for (const id of (url.searchParams.get("ids") ?? "").split(",").filter(isId).slice(0, 10)) {
			const found = await get(env, car, `dj-res:${id}`);
			if (found) answers[id] = JSON.parse(found.body);
		}
		return reply({ ...JSON.parse(session.body), answers });
	}
	if (request.method !== "POST") return reply({ error: "method not allowed" }, 405);
	const body = await readJson(request, 1000);
	let wanted = null;
	if (body?.type === "search" && text(body.q, 100)) wanted = { type: "search", q: text(body.q, 100) };
	if (body?.type === "add" && /^spotify:track:[A-Za-z0-9]{22}$/.test(body.uri ?? "") && text(body.name))
		wanted = { type: "add", uri: body.uri, name: text(body.name), artists: text(body.artists) };
	if (!wanted || !isId(body.id)) return reply({ error: "bad request" }, 400);
	const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM docs WHERE car = ? AND kind LIKE 'dj-req:%'").bind(car).first();
	if (waiting.n >= MAX_PENDING) return reply({ error: "The car is catching up. Try again in a moment." }, 429);
	await put(env, car, `dj-req:${body.id}`, wanted, now);
	return reply({});
}

/** Returns null for a path that is not one of these. */
export async function guests(request, env, now, reply, url) {
	if (url.pathname === "/spotify/callback" || url.pathname === "/spotify/code") return spotify(request, env, now, reply, url);
	if (url.pathname === "/dj" && request.method === "GET") return html(DJ_PAGE);
	if (url.pathname === "/dj/host") return host(request, env, now, reply);
	if (url.pathname === "/dj/guest") return passenger(request, env, now, reply, url);
	return null;
}
