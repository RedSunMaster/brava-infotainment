/** The car logbook's arithmetic. The phone keeps the logbook; the car says how far it has recorded and shows what is due. */
export interface Entry { id: string; type: "fuel" | "service"; date: string; odo: number; litres?: number; cost?: number; note?: string }
export interface Reminders { wof?: string; rego?: string; serviceKm?: number }
export type TripTag = "business" | "personal";
/** `tags` marks trips for the trip log, by the time each started. */
export interface Book { entries: Entry[]; reminders: Reminders; odometer: { km: number; carDistanceM: number } | null; tags?: Record<string, TripTag> }

export const EMPTY: Book = { entries: [], reminders: {}, odometer: null };

/** The last reading typed in, plus what the car has driven since. */
export function odometerNow(book: Book, carDistanceM: number | null): number | null {
	if (!book.odometer) return null;
	const since = carDistanceM === null ? 0 : Math.max(0, carDistanceM - book.odometer.carDistanceM) / 1000;
	return Math.round(book.odometer.km + since);
}

/** Litres per 100 km over the latest run of fill-ups, taking each as filling the tank. */
export function economy(entries: readonly Entry[]): number | null {
	const fills = entries.filter((e) => e.type === "fuel" && e.litres).sort((a, b) => a.odo - b.odo).slice(-6);
	if (fills.length < 2) return null;
	const distance = fills[fills.length - 1].odo - fills[0].odo;
	// The first fill's fuel was burnt before the distance being measured.
	return distance > 0 ? (fills.slice(1).reduce((sum, e) => sum + e.litres!, 0) / distance) * 100 : null;
}

/** Fuel cost per kilometre over the latest run of priced fill-ups, or null until there are two. */
export function fuelPerKm(entries: readonly Entry[]): number | null {
	let run: Entry[] = [];
	for (const fill of entries.filter((e) => e.type === "fuel").sort((a, b) => a.odo - b.odo)) {
		// A fill with no price breaks the run, but the distance after it can be measured from there.
		if (fill.cost) run.push(fill);
		else run = [fill];
	}
	const fills = run.slice(-6);
	if (fills.length < 2) return null;
	const distance = fills[fills.length - 1].odo - fills[0].odo;
	return distance > 0 ? fills.slice(1).reduce((sum, e) => sum + e.cost!, 0) / distance : null;
}

/** What was spent in a month given as "2026-12". */
export function monthSpend(entries: readonly Entry[], month: string): { fuel: number; service: number } {
	const total = { fuel: 0, service: 0 };
	for (const entry of entries) if (entry.date.startsWith(month)) total[entry.type] += entry.cost ?? 0;
	return total;
}

const SOON_DAYS = 30;
const SOON_KM = 1000;

export function dueList({ reminders }: Book, odo: number | null, today: Date): { title: string; detail: string; soon: boolean }[] {
	const out: { title: string; detail: string; soon: boolean }[] = [];
	const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
	for (const [title, date] of [["WOF", reminders.wof], ["Rego", reminders.rego]] as const) {
		if (!date) continue;
		const days = Math.round((Date.parse(`${date}T00:00:00Z`) - start) / 86_400_000);
		out.push({ title, detail: days < 0 ? `Overdue by ${-days} days` : days === 0 ? "Due today" : `Due in ${days} days`, soon: days <= SOON_DAYS });
	}
	if (reminders.serviceKm) {
		const left = odo === null ? null : reminders.serviceKm - odo;
		out.push({ title: "Service", detail: left === null ? `At ${reminders.serviceKm} km` : left < 0 ? `Overdue by ${-left} km` : `Due in ${left} km`, soon: left !== null && left <= SOON_KM });
	}
	return out;
}

/** The logbook as the relay hands it to the car, or null if it is missing or not shaped like one. */
export function readBook(value: unknown): Book | null {
	const book = value as Partial<Book> | null;
	if (!book || typeof book !== "object" || !Array.isArray(book.entries) || !book.reminders || typeof book.reminders !== "object") return null;
	const { wof, rego, serviceKm } = book.reminders as Reminders;
	const date = (text: unknown) => typeof text === "string" && /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined;
	const odometer = book.odometer && Number.isFinite(book.odometer.km) && Number.isFinite(book.odometer.carDistanceM) ? { km: book.odometer.km, carDistanceM: book.odometer.carDistanceM } : null;
	return { entries: [], reminders: { wof: date(wof), rego: date(rego), serviceKm: Number.isFinite(serviceKm) && (serviceKm as number) > 0 ? serviceKm : undefined }, odometer };
}

export type DueTone = "ok" | "soon" | "overdue" | "unset";
export interface DueTile { title: string; value: string; detail: string; tone: DueTone }

const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" });

/** WOF, rego and service as three tiles for the car screen, set or not. */
export function dueTiles({ reminders }: Book, odo: number | null, today: Date): DueTile[] {
	const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
	const byDate = (title: string, date: string | undefined): DueTile => {
		if (!date) return { title, value: "Not set", detail: "Add it in the phone app", tone: "unset" };
		const days = Math.round((Date.parse(`${date}T00:00:00Z`) - start) / 86_400_000);
		const value = days < 0 ? `${-days} ${-days === 1 ? "day" : "days"} over` : days === 0 ? "Today" : `${days} ${days === 1 ? "day" : "days"}`;
		return { title, value, detail: `${days < 0 ? "Was due" : "Due"} ${shortDate(date)}`, tone: days < 0 ? "overdue" : days <= SOON_DAYS ? "soon" : "ok" };
	};
	const km = reminders.serviceKm;
	const left = km && odo !== null ? km - odo : null;
	const service: DueTile = !km ? { title: "Service", value: "Not set", detail: "Add it in the phone app", tone: "unset" }
		: left === null ? { title: "Service", value: `${km.toLocaleString("en-NZ")} km`, detail: "Set the odometer in the phone app", tone: "ok" }
		: { title: "Service", value: left < 0 ? `${(-left).toLocaleString("en-NZ")} km over` : `${left.toLocaleString("en-NZ")} km`, detail: `${left < 0 ? "Was due" : "Due"} at ${km.toLocaleString("en-NZ")} km`, tone: left < 0 ? "overdue" : left <= SOON_KM ? "soon" : "ok" };
	return [byDate("WOF", reminders.wof), byDate("Rego", reminders.rego), service];
}
