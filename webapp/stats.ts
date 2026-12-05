/** The Trips and Explore pages, drawn from what the car last sent. */
import type { CarStats } from "../src/lib/carStats";
import { dots } from "./dots";

const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
const duration = (seconds: number) => {
	const minutes = Math.round(seconds / 60);
	return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};
const day = (at: number) => new Date(at).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short" });
const score = (value: number | null) => value === null ? "–" : Math.round(value);

/** Text is only ever set as text, never as HTML. */
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (text !== undefined) node.textContent = text;
	if (className) node.className = className;
	return node;
}

function card(title: string, ...content: Node[]) {
	const article = element("article");
	article.append(element("h2", title), ...content);
	return article;
}

const empty = (text: string) => element("p", text, "muted");

function hero(title: string, figure: string, caption: string) {
	const article = card(title, dots(figure), empty(caption));
	article.className = "hero";
	return article;
}

function tiles(items: [string, string | number][]) {
	const grid = element("div", undefined, "tiles");
	for (const [label, value] of items) {
		const tile = element("div");
		tile.append(element("strong", String(value)), element("small", label));
		grid.append(tile);
	}
	return grid;
}

function bar(title: string, detail: string, fraction: number, done: boolean) {
	const row = element("div", undefined, done ? "bar done" : "bar"), line = element("div"), progress = element("progress");
	line.append(element("span", title), element("small", detail));
	progress.max = 1;
	progress.value = Math.max(0, Math.min(1, fraction || 0));
	progress.setAttribute("aria-label", title);
	row.append(line, progress);
	return row;
}

function list(rows: [string, string, string?][], none: string) {
	if (!rows.length) return empty(none);
	const items = element("ul", undefined, "list");
	for (const [title, detail, value] of rows) {
		const item = element("li"), text = element("div");
		text.append(element("span", title), element("small", detail));
		item.append(text, element("b", value ?? ""));
		items.append(item);
	}
	return items;
}

export function tripsPage({ driving, streaks, challenges, recentTrips }: CarStats): Node[] {
	const { week } = driving;
	const thisWeek = hero("This week", (week.distanceM / 1000).toFixed(1), `kilometres · ${week.trips} ${week.trips === 1 ? "trip" : "trips"} · ${duration(week.drivingS)}`);
	thisWeek.append(tiles([["Day streak", streaks.days], ["Smooth in a row", streaks.smooth], ["Week's score", score(week.averageScore)]]));
	const goals = [...challenges.daily, ...challenges.weekly];
	return [
		thisWeek,
		card("Challenges", ...(goals.length ? goals.map((c) => bar(c.title, c.done ? "Done" : c.display, c.fraction, c.done)) : [empty("None right now.")])),
		card("Recent trips", list(recentTrips.map((trip) => [day(trip.start), `${km(trip.distanceM)} · ${duration(trip.movingS)}`, trip.score === null ? "" : `Score ${trip.score}`]), "No trips yet.")),
		card("All time", tiles([["Trips", driving.trips], ["Distance", km(driving.distanceM)], ["Driving", duration(driving.drivingS)], ["Best score", score(driving.bestScore)], ["Average score", score(driving.averageScore)], ["Best day streak", streaks.bestDays]])),
	];
}

export function explorePage({ exploration, pacman }: CarStats, showFog: () => void): Node[] {
	const fog = element("button", "See the Fog of War map", "primary wide");
	fog.addEventListener("click", showFog);
	const { suburbs, milestones } = exploration;
	return [
		hero("Uncovered", exploration.areaKm2.toFixed(1), `square kilometres · ${km(exploration.distanceKm * 1000)} recorded`),
		fog,
		card("Suburbs", ...(suburbs.length ? suburbs.map((s) => bar(s.name, `${Math.floor(Math.min(1, s.share) * 100)}%`, s.share, s.share >= 1)) : [empty("Drive through a suburb to start filling it in.")])),
		card("Milestones", list(milestones.map((m) => [m.title, day(m.at)]), "None reached yet.")),
		card("Pac-Man", tiles([["Score", pacman.score], ["Today", pacman.today], ["Best day", pacman.bestDay], ["Dots eaten", pacman.dots], ["Best streak", pacman.bestStreak], ["Ghosts eaten", pacman.ghostsEaten], ["Times caught", pacman.caught], ["Fruit", pacman.fruit]])),
	];
}
