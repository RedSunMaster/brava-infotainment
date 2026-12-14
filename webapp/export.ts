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
