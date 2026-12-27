/** Reading a place shared to the app from Google Maps, a website or anywhere else. */
export type Shared =
	| { kind: "place"; name: string; coords: [number, number] }
	| { kind: "short"; url: string; name: string }
	| { kind: "search"; query: string };

const point = (lat: string, lng: string): [number, number] | null => {
	const a = Number(lat), b = Number(lng);
	return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [b, a] : null;
};
/** Whether something typed or pasted holds a link to read, rather than being words to search for. */
export const hasLink = (text: string) => /https?:\/\/\S|geo:-?\d/.test(text);
const NUMBER = "(-?\\d{1,3}\\.\\d+)";
// In order of trust: the pin itself, then the point asked for, then only where the map happened to be looking.
const PATTERNS = [
	`!3d${NUMBER}!4d${NUMBER}`,
	`[?&](?:q|query|ll|destination|daddr|coordinate)=${NUMBER},\\+?${NUMBER}`,
	`^geo:${NUMBER},${NUMBER}`,
	`/(?:place|search|dir)/${NUMBER},\\+?${NUMBER}`,
	`@${NUMBER},${NUMBER}`,
].map((source) => new RegExp(source));

export function readShared(title: string, text: string, url: string): Shared | null {
	const link = url.trim() || /(?:https?:\/\/|geo:)\S+/.exec(text)?.[0] || "";
	const words = text.replace(link, "").trim() || title.trim();
	const name = words.split("\n")[0].slice(0, 200);
	if (link) {
		let decoded = link;
		try { decoded = decodeURIComponent(link); } catch { /* Read as it is. */ }
		for (const pattern of PATTERNS) {
			const found = pattern.exec(decoded);
			const coords = found && point(found[1], found[2]);
			if (coords) return { kind: "place", name: name || /\/place\/([^/@]+)/.exec(decoded)?.[1].replace(/\+/g, " ") || "Shared place", coords };
		}
		if (/^https:\/\/(maps\.app\.goo\.gl|goo\.gl)\//.test(link)) return { kind: "short", url: link, name };
		const named = /\/place\/([^/@]+)/.exec(decoded)?.[1] ?? /[?&](?:q|query|destination)=([^&]+)/.exec(decoded)?.[1];
		if (named) return { kind: "search", query: named.replace(/\+/g, " ") };
	}
	return words ? { kind: "search", query: words.replace(/\s+/g, " ").slice(0, 200) } : null;
}
