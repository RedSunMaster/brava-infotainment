/** The Trips and Explore pages, drawn from what the car last sent. */
import type { CarStats } from "../src/lib/carStats";
import { dots } from "./dots";

const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
/** A total short enough for one line of a tile: "14.7 h", or "121 h" once the part hour no longer matters. */
const short = (value: number, unit: string) => `${value < 100 ? value.toFixed(1) : Math.round(value).toLocaleString("en-NZ")} ${unit}`;
const duration = (seconds: number) => seconds < 3570 ? `${Math.round(seconds / 60)} min` : short(seconds / 3600, "h");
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

/** The week so far, shown above every part of the Trips tab. */
export function weekSummary({ driving, streaks }: CarStats): Node {
	const { week } = driving;
	return tiles([["km this week", (week.distanceM / 1000).toFixed(1)], [week.trips === 1 ? "trip" : "trips", week.trips], ["day streak", streaks.days]]);
}

/** Everything that is for fun rather than for using the car: challenges, totals, exploring and Pac-Man. */
export function statsPage({ driving, streaks, challenges, exploration, pacman }: CarStats, showFog: () => void): Node[] {
	const goals = [...challenges.daily, ...challenges.weekly];
	const fog = element("button", "See the Fog of War map", "wide");
	fog.addEventListener("click", showFog);
	const { suburbs, milestones } = exploration;
	return [
		card("Challenges", ...(goals.length ? goals.map((c) => bar(c.title, c.done ? "Done" : c.display, c.fraction, c.done)) : [empty("None right now.")])),
		card("All time", tiles([["Trips", driving.trips], ["Distance", short(driving.distanceM / 1000, "km")], ["Driving", duration(driving.drivingS)], ["Best score", score(driving.bestScore)], ["Week's score", score(driving.week.averageScore)], ["Best day streak", streaks.bestDays]])),
		hero("Uncovered", exploration.areaKm2.toFixed(1), `square kilometres · ${km(exploration.distanceKm * 1000)} recorded`),
		fog,
		card("Suburbs", ...(suburbs.length ? suburbs.map((s) => bar(s.name, `${Math.floor(Math.min(1, s.share) * 100)}%`, s.share, s.share >= 1)) : [empty("Drive through a suburb to start filling it in.")])),
		card("Milestones", list(milestones.map((m) => [m.title, day(m.at)]), "None reached yet.")),
		card("Pac-Man", tiles([["Score", pacman.score], ["Today", pacman.today], ["Best day", pacman.bestDay], ["Dots eaten", pacman.dots], ["Best streak", pacman.bestStreak], ["Ghosts eaten", pacman.ghostsEaten]])),
	];
}
