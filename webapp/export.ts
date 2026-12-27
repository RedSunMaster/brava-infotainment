/** The trip log as a spreadsheet file. Kept free of imports so it can be tested. */
export interface LogTrip { start: number; end: number; distanceM: number; movingS: number; fromName?: string | null; toName?: string | null }
export type Range = "month" | "last-month" | "tax-year" | "all";

export const RANGES: [Range, string][] = [["month", "This month"], ["last-month", "Last month"], ["tax-year", "This tax year"], ["all", "Everything"]];

/** The first moment of a range and the first after it, in the phone's own time. The New Zealand tax year starts on 1 April. */
export function rangeOf(range: Range, now: Date): [number, number] {
	const year = now.getFullYear(), month = now.getMonth();
	if (range === "month") return [new Date(year, month, 1).getTime(), Infinity];
	if (range === "last-month") return [new Date(year, month - 1, 1).getTime(), new Date(year, month, 1).getTime()];
	if (range === "tax-year") return [new Date(month >= 3 ? year : year - 1, 3, 1).getTime(), Infinity];
	return [0, Infinity];
}

/** Every trip known of: the history, and the latest ones in case it was sent before they were driven. */
export function logTrips<T extends LogTrip>(history: readonly T[], latest: readonly T[]): T[] {
	const recent = new Set(latest.map((trip) => trip.start));
	return [...latest, ...history.filter((trip) => !recent.has(trip.start))];
}

/** What to say about a file, so that one missing the start of the time asked for is never taken for the whole of it. `carOldest` is when the oldest trip the car keeps began, if it says. */
export function exportNote(count: number, from: number, trips: readonly LogTrip[], carOldest: number | null): string {
	const oldest = trips.reduce((first, trip) => Math.min(first, trip.start), Infinity);
	const day = (at: number) => new Date(at).toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric" });
	const total = count ? `${count} ${count === 1 ? "trip" : "trips"}.` : "No trips in that time.";
	if (oldest <= from || oldest === Infinity) return total;
	return `${total} The trip log only goes back to ${day(oldest)}.${carOldest !== null && carOldest < oldest ? ` The car has trips from ${day(carOldest)} that this phone does not.` : ""}`;
}

/** A name starting like a formula is made plain text, so a spreadsheet does not run it. */
const cell = (value: string) => {
	const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
	return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const two = (n: number) => String(n).padStart(2, "0");
const date = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const clock = (at: number) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

export function tripCsv(trips: readonly LogTrip[], tags: Record<string, string>): string {
	const rows = [["Date", "Start", "End", "From", "To", "Kilometres", "Minutes moving", "Purpose"]];
	for (const trip of [...trips].sort((a, b) => a.start - b.start)) {
		const tag = tags[String(trip.start)];
		rows.push([date(trip.start), clock(trip.start), clock(trip.end), trip.fromName ?? "", trip.toName ?? "", (trip.distanceM / 1000).toFixed(1), String(Math.round(trip.movingS / 60)), tag === "business" ? "Business" : tag === "personal" ? "Personal" : ""]);
	}
	return rows.map((row) => row.map(cell).join(",")).join("\r\n");
}
