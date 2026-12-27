/**
 * The notifications that need more than one upload to decide: a trip's summary, and WOF, rego and service reminders.
 * Each remembers what it has already said (in the `docs` table), so nothing is sent twice.
 */
import { notify, readDoc, writeDoc } from "./extras.mjs";
import { odometerNow } from "../src/lib/logbook.ts";

const RECENT_MS = 24 * 60 * 60 * 1000;
/** Nothing from the car for this long means it is switched off, or in a long dead zone (it reports its position every few seconds). */
export const QUIET_MS = 30 * 60 * 1000;
/** The car's last minute may not have been sent before it was switched off, which is not worth saying a trip again for. */
const LONGER_M = 2000;
/** A car back within this time, this far from where it was last seen, drove there without signal. */
const DEAD_ZONE_MS = 2 * 60 * 60 * 1000;
const DROVE_ON_M = 5000;
const ZONE = "Pacific/Auckland";

/**
 * Sends the newest finished trip's summary. The car is usually switched off before it can file a trip, so a trip still
 * marked `open` counts too once the car has gone quiet (`quiet`). If that was only a dead zone, the trip is said again when
 * it finishes, in place of the first.
 */
export async function summarise(env, car, stats, now, quiet = false) {
	// An older car does not mark its open trip, and would be announced part way through a drive.
	if (!stats?.tripStates || !Array.isArray(stats.recentTrips)) return;
	const fresh = stats.recentTrips.slice(0, 3).filter((trip) => Number.isFinite(trip?.start) && Number.isFinite(trip.distanceM) && now - trip.end < RECENT_MS && (quiet || !trip.open));
	// `said` is how long each was when it was announced. Trips announced before that was kept are not in it.
	const { starts: told = [], said = {} } = (await readDoc(env, car, "summarised")) ?? {};
	const unsaid = fresh.filter((trip) => !told.includes(trip.start) || trip.distanceM > said[trip.start] + LONGER_M);
	if (!unsaid.length) return;
	const starts = [...told.filter((start) => !unsaid.some((trip) => trip.start === start)), ...unsaid.map((trip) => trip.start)].slice(-20);
	const lengths = { ...said, ...Object.fromEntries(unsaid.map((trip) => [trip.start, trip.distanceM])) };
	await writeDoc(env, car, "summarised", { starts, said: Object.fromEntries(starts.filter((start) => start in lengths).map((start) => [start, lengths[start]])) }, now);
	const trip = unsaid[0];
	const parts = [`${(trip.distanceM / 1000).toFixed(1)} km`, `${Math.max(1, Math.round((trip.movingS || 0) / 60))} min`];
	if (Number.isFinite(trip.score)) parts.push(`score ${trip.score}`);
	await notify(env, car, { title: trip.toName ? `Trip to ${String(trip.toName).slice(0, 60)}` : "Trip finished", body: parts.join(" · "), tag: "trip" }, now);
}

/**
 * Whether a car heard from again was only out of range: part way through a trip when last heard, and now well down the road.
 * One that was switched off starts where it stopped, usually with its last trip still open too, and that is worth saying.
 */
export async function droveOn(env, car, before, here, now) {
	if (now - before.updated > DEAD_ZONE_MS) return false;
	const there = JSON.parse(before.body);
	const north = (here.lat - there.lat) * 111320, east = (here.lng - there.lng) * 111320 * Math.cos((here.lat * Math.PI) / 180);
	if (Math.hypot(north, east) < DROVE_ON_M) return false;
	const stats = await env.DB.prepare("SELECT body FROM stats WHERE car = ?").bind(car).first();
	return !!stats && !!JSON.parse(stats.body).recentTrips?.[0]?.open;
}

/** Today's date and hour where the car is. */
function local(now) {
	const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now)).map((part) => [part.type, part.value]));
	return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** Each reminder that has reached a new stage: a month, a week and a day ahead, then overdue. */
export function dueReminders(book, carDistanceM, today, told = {}) {
	const messages = [], next = { ...told };
	const say = (kind, key, title, body) => {
		if (told[kind] === key) return;
		next[kind] = key;
		messages.push({ title, body, tag: `due-${kind}` });
	};
	for (const [kind, label] of [["wof", "WOF"], ["rego", "Rego"]]) {
		const date = book?.reminders?.[kind];
		if (typeof date !== "string") continue;
		const days = Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
		const stage = days < 0 ? "over" : days <= 1 ? "1" : days <= 7 ? "7" : days <= 30 ? "30" : null;
		if (stage) say(kind, `${date}:${stage}`, days < 0 ? `${label} is overdue` : days === 0 ? `${label} is due today` : `${label} is due in ${days} ${days === 1 ? "day" : "days"}`, `Due date ${date.split("-").reverse().join("/")}.`);
	}
	const at = book?.reminders?.serviceKm;
	const odo = book?.odometer ? odometerNow(book, carDistanceM) : null;
	if (at && odo !== null) {
		const left = at - odo;
		const stage = left < 0 ? "over" : left <= 200 ? "200" : left <= 1000 ? "1000" : null;
		if (stage) say("service", `${at}:${stage}`, left < 0 ? "Service is overdue" : `Service is due in ${left} km`, `Due at ${at} km.`);
	}
	return { messages, told: next };
}

/** Run every few minutes for each car with a phone that wants notifications. */
export async function sweep(env, now) {
	const { results } = await env.DB.prepare("SELECT car FROM docs WHERE kind = ?").bind("push").all();
	const { date, hour } = local(now);
	for (const { car } of results) {
		try {
			const [stats, location] = await Promise.all(["stats", "location"].map((table) => env.DB.prepare(`SELECT body, updated FROM ${table} WHERE car = ?`).bind(car).first()));
			const data = stats ? JSON.parse(stats.body) : null;
			if (data && now - stats.updated >= QUIET_MS && (!location || now - location.updated >= QUIET_MS)) await summarise(env, car, data, now, true);
			// Reminders are not worth waking anyone for.
			if (hour < 9 || hour >= 20) continue;
			const book = await readDoc(env, car, "logbook");
			if (!book) continue;
			const { messages, told } = dueReminders(book, data?.carDistanceM ?? null, date, (await readDoc(env, car, "reminded")) ?? {});
			if (!messages.length) continue;
			await writeDoc(env, car, "reminded", told, now);
			for (const message of messages) await notify(env, car, message, now);
		} catch (error) {
			console.warn("could not check a car's notifications:", error);
		}
	}
}
