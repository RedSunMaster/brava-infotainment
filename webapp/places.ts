/** Home, Work and favourites, changed from the phone. The car applies each change the next time it is online. */
import { element } from "./stats";
import type { Api } from "./api";
import type { PlaceEdit } from "../src/lib/placeEdits";

interface Shared { id?: string; label: string; name: string; marker: string }
export interface Spot { name: string; coords: [number, number] }

export function placeManager(api: Api, profile: () => string | null) {
	const card = element("article");
	let places: Shared[] | null = null;
	let edits: PlaceEdit[] = [];
	let problem = "";

	async function read<T>(path: string): Promise<T | null> {
		const response = await api(path);
		if (!response.ok) throw new Error();
		return ((await response.json()) as { value: T | null }).value;
	}

	/** Adds a change for the car, on top of whatever is still waiting. */
	async function send(edit: Omit<PlaceEdit, "id" | "profile">): Promise<boolean> {
		const driver = profile();
		if (!driver) return false;
		try {
			const waiting = (await read<{ items: PlaceEdit[] }>("/place-edits"))?.items ?? [];
			// A later choice for Home or Work replaces one still waiting.
			const others = waiting.filter((item) => !(item.profile === driver && (edit.op === "home" || edit.op === "work") && item.op === edit.op));
			const items = [...others, { ...edit, id: Date.now().toString(36), profile: driver }].slice(-20);
			if (!(await api("/place-edits", { method: "PUT", body: JSON.stringify({ items }) })).ok) throw new Error();
			edits = items;
			problem = "";
			draw();
			return true;
		} catch {
			problem = "Could not save that. Check your internet and try again.";
			draw();
			return false;
		}
	}

	function row(title: string, detail: string, action?: { label: string; run: () => void }) {
		const item = element("li"), text = element("div");
		text.append(element("span", title), element("small", detail));
		item.append(text);
		if (action) {
			const button = element("button", action.label, "chip");
			button.type = "button";
			button.addEventListener("click", () => { button.disabled = true; action.run(); });
			item.append(button);
		}
		return item;
	}

	function draw() {
		const body: Node[] = [element("h2", "Saved places")];
		if (places === null) body.push(element("p", "In the car, open Settings, then Phone, and turn on Share saved places to manage Home, Work and favourites here.", "muted"));
		else {
			const list = element("ul", undefined, "list");
			const removing = new Set(edits.filter((edit) => edit.op === "remove").map((edit) => edit.target));
			for (const place of places) {
				const target = place.label === "Home" ? "home" : place.label === "Work" ? "work" : place.id;
				list.append(row(`${place.marker} ${place.label || place.name}`, target && removing.has(target) ? "Removing when the car is next online" : place.label ? place.name : "Favourite",
					target && !removing.has(target) ? { label: "Remove", run: () => void send({ op: "remove", target }) } : undefined));
			}
			for (const edit of edits.filter((item) => item.op !== "remove")) {
				list.append(row(edit.name ?? "", `${edit.op === "home" ? "New Home" : edit.op === "work" ? "New Work" : "New favourite"}, waiting for the car`));
			}
			body.push(list, element("p", "To add one, search for it on the Home tab and choose Save this place.", "muted"));
		}
		if (problem) body.push(element("p", problem, "muted"));
		card.replaceChildren(...body);
	}

	async function load() {
		try {
			const [shared, waiting] = await Promise.all([read<{ places: Shared[] }>("/places"), read<{ items: PlaceEdit[] }>("/place-edits").catch((): null => null)]);
			places = shared?.places ?? null;
			edits = waiting?.items ?? [];
			problem = "";
			draw();
		} catch {
			if (places === null) card.replaceChildren(element("h2", "Saved places"), element("p", "Could not load. Check your internet.", "muted"));
		}
	}

	const save = (op: "home" | "work" | "favourite", { name, coords: [lng, lat] }: Spot) => send({ op, name, lat, lng });
	return { card, load, save, shared: () => places !== null };
}
