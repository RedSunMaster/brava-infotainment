import type { CarStats } from "../src/lib/carStats";

type Row = [string, string | number];

const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
const minutes = (seconds: number) => `${Math.round(seconds / 60)} min`;
const day = (at: number) => new Date(at).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short" });
const score = (value: number | null) => value ?? "–";

/** Text is only ever set as text, never as HTML. */
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (text !== undefined) node.textContent = text;
	return node;
}

function card(title: string, rows: Row[], empty = "Nothing yet.") {
	const article = element("article"), list = element("dl");
	for (const [label, value] of rows) list.append(element("dt", label), element("dd", String(value)));
	article.append(element("h2", title), rows.length ? list : element("p", empty));
	return article;
}

export function renderStats(view: HTMLElement, stats: CarStats | null, updated: number | null) {
	if (!stats) { view.replaceChildren(element("p", "No stats yet. They arrive within a minute or so of the car running with internet.")); return; }
	const { driving, streaks, challenges, exploration, pacman } = stats;
	view.replaceChildren(
		element("p", `${stats.profile} · updated ${new Date(updated ?? 0).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" })}`),
		card("Driving", [["Trips", driving.trips], ["Distance", km(driving.distanceM)], ["Time driving", minutes(driving.drivingS)], ["This week", km(driving.week.distanceM)], ["Average smooth score", score(driving.averageScore)], ["Best smooth score", score(driving.bestScore)]]),
		card("Streaks", [["Days in a row", streaks.days], ["Best run of days", streaks.bestDays], ["Smooth trips in a row", streaks.smooth]]),
		card("Challenges", [...challenges.daily, ...challenges.weekly].map((c): Row => [c.title, c.done ? "Done" : c.display])),
		card("Pac-Man", [["Score", pacman.score], ["Dots eaten", pacman.dots], ["Best day", pacman.bestDay], ["Best streak", pacman.bestStreak], ["Ghosts eaten", pacman.ghostsEaten], ["Times caught", pacman.caught], ["Fruit", pacman.fruit]]),
		card("Fog of War", [["Area uncovered", `${exploration.areaKm2.toFixed(2)} km²`], ["Distance recorded", `${exploration.distanceKm.toFixed(1)} km`], ["Suburbs", exploration.suburbs.length], ["Milestones", exploration.milestones.length]]),
		card("Recent trips", stats.recentTrips.map((trip): Row => [`${day(trip.start)} · ${km(trip.distanceM)}`, trip.score === null ? minutes(trip.movingS) : `Score ${trip.score}`])),
	);
}
