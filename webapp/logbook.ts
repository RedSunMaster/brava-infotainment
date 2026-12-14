/** The car logbook card: odometer, fuel, servicing and reminders. */
import { element } from "./stats";
import { dueList, economy, EMPTY, fuelPerKm, monthSpend, odometerNow, type Book, type Entry, type Reminders, type TripTag } from "../src/lib/logbook";
import { KEPT_HEADER } from "./cache";
import type { Api } from "./api";

function field(label: string, type: string, value = "") {
	const wrap = element("label", label), input = element("input");
	input.type = type;
	input.value = value;
	if (type === "number") { input.inputMode = "decimal"; input.step = "any"; input.min = "0"; }
	wrap.append(input);
	return { wrap, input };
}

/** One card, kept for the life of the app so a half-typed entry survives the page being redrawn. */
export function logbook(api: Api, carDistanceM: () => number | null) {
	const card = element("article");
	let book: Book | null = null;
	/** Showing the phone's kept copy, which may be out of date and so is not saved over the real one. */
	let kept = false;
	let editing: string | null = null;
	let showAll = false;
	const message = element("p", "", "muted");
	message.setAttribute("role", "status");

	async function read(): Promise<Book> {
		const response = await api("/logbook");
		if (!response.ok) throw new Error();
		kept = response.headers.has(KEPT_HEADER);
		return ((await response.json()) as { value: Book | null }).value ?? EMPTY;
	}

	async function save(next: Book) {
		if (kept) { message.textContent = "You're offline. The logbook can be changed once you're connected."; return; }
		message.textContent = "Saving…";
		try {
			if (!(await api("/logbook", { method: "PUT", body: JSON.stringify(next) })).ok) throw new Error();
			book = next;
			editing = null;
			message.textContent = "";
			draw();
		} catch { message.textContent = "Could not save. Check your internet and try again."; }
	}

	function form(title: string, fields: ReturnType<typeof field>[], submit: () => void) {
		const details = element("details"), body = element("form");
		body.append(...fields.map((item) => item.wrap), element("button", "Save", "primary"));
		body.addEventListener("submit", (event) => { event.preventDefault(); submit(); });
		details.append(element("summary", title), body);
		return details;
	}

	function draw() {
		if (!book) return;
		const current = book, odo = odometerNow(current, carDistanceM());
		const today = new Date().toLocaleDateString("en-CA");
		const rows = element("ul", undefined, "list");
		for (const due of dueList(current, odo, new Date())) {
			const row = element("li", undefined, due.soon ? "soon" : "");
			row.append(element("span", due.title), element("b", due.detail));
			rows.append(row);
		}
		const used = economy(current.entries);

		const reading = field("Odometer now (km)", "number");
		const setOdometer = form(odo === null ? "Set the odometer" : "Correct the odometer", [reading], () => {
			const km = Number(reading.input.value);
			if (km > 0) void save({ ...current, odometer: { km, carDistanceM: carDistanceM() ?? 0 } });
		});

		const add = (type: Entry["type"]) => {
			const date = field("Date", "date", today), at = field("Odometer (km)", "number", odo === null ? "" : String(odo));
			const litres = field("Litres", "number"), cost = field("Cost ($)", "number"), note = field("Note", "text");
			const shown = type === "fuel" ? [date, at, litres, cost] : [date, at, cost, note];
			return form(type === "fuel" ? "Add a fill-up" : "Add servicing", shown, () => {
				if (!date.input.value || !(Number(at.input.value) > 0)) { message.textContent = "A date and an odometer reading are needed."; return; }
				const entry: Entry = { id: Date.now().toString(36), type, date: date.input.value, odo: Number(at.input.value), litres: Number(litres.input.value) || undefined, cost: Number(cost.input.value) || undefined, note: note.input.value.trim() || undefined };
				void save({ ...current, entries: [entry, ...current.entries].slice(0, 500) });
			});
		};

		const wof = field("WOF due", "date", current.reminders.wof), rego = field("Rego due", "date", current.reminders.rego);
		const service = field("Next service at (km)", "number", current.reminders.serviceKm?.toString());
		const reminders = form("Set reminders", [wof, rego, service], () => {
			const next: Reminders = { wof: wof.input.value || undefined, rego: rego.input.value || undefined, serviceKm: Number(service.input.value) || undefined };
			void save({ ...current, reminders: next });
		});

		const editForm = (entry: Entry) => {
			const date = field("Date", "date", entry.date), at = field("Odometer (km)", "number", String(entry.odo));
			const litres = field("Litres", "number", entry.litres?.toString()), cost = field("Cost ($)", "number", entry.cost?.toString()), note = field("Note", "text", entry.note);
			const fields = entry.type === "fuel" ? [date, at, litres, cost] : [date, at, cost, note];
			const body = element("form", undefined, "edit"), cancel = element("button", "Cancel");
			cancel.type = "button";
			cancel.addEventListener("click", () => { editing = null; message.textContent = ""; draw(); });
			body.append(...fields.map((item) => item.wrap), element("button", "Save changes", "primary"), cancel);
			body.addEventListener("submit", (event) => {
				event.preventDefault();
				if (!date.input.value || !(Number(at.input.value) > 0)) { message.textContent = "A date and an odometer reading are needed."; return; }
				const changed: Entry = { ...entry, date: date.input.value, odo: Number(at.input.value), litres: Number(litres.input.value) || undefined, cost: Number(cost.input.value) || undefined, note: note.input.value.trim() || undefined };
				void save({ ...current, entries: current.entries.map((other) => other.id === entry.id ? changed : other) });
			});
			return body;
		};

		const history = element("ul", undefined, "list");
		for (const entry of showAll ? current.entries : current.entries.slice(0, 10)) {
			if (editing === entry.id) {
				const row = element("li");
				row.append(editForm(entry));
				history.append(row);
				continue;
			}
			const row = element("li"), text = element("div"), edit = element("button", "Edit", "chip"), remove = element("button", "Remove", "chip");
			text.append(element("span", entry.type === "fuel" ? `Fuel${entry.litres ? ` · ${entry.litres} L` : ""}` : `Service${entry.note ? ` · ${entry.note}` : ""}`),
				element("small", `${entry.date} · ${entry.odo} km${entry.cost ? ` · $${entry.cost.toFixed(2)}` : ""}`));
			edit.addEventListener("click", () => { editing = entry.id; draw(); });
			remove.addEventListener("click", () => { if (confirm("Remove this entry?")) void save({ ...current, entries: current.entries.filter((other) => other.id !== entry.id) }); });
			const buttons = element("div", undefined, "chips");
			buttons.append(edit, remove);
			row.append(text, buttons);
			history.append(row);
		}
		const more: Node[] = [];
		if (current.entries.length > 10) {
			const button = element("button", showAll ? "Show fewer" : `Show all ${current.entries.length}`, "wide");
			button.type = "button";
			button.addEventListener("click", () => { showAll = !showAll; draw(); });
			more.push(button);
		}

		const spend: Node[] = [];
		const perKm = fuelPerKm(current.entries);
		const month = today.slice(0, 7), spent = monthSpend(current.entries, month);
		if (perKm) spend.push(element("p", `Fuel costs about $${(perKm * 100).toFixed(2)} per 100 km.`));
		if (spent.fuel || spent.service) spend.push(element("p", `This month: $${spent.fuel.toFixed(2)} on fuel${spent.service ? ` and $${spent.service.toFixed(2)} on servicing` : ""}.`));

		card.replaceChildren(element("h2", "Logbook"),
			element("p", odo === null ? "Enter the odometer reading once and the car's trips keep it counting." : `About ${odo.toLocaleString("en-NZ")} km${used ? ` · ${used.toFixed(1)} L/100 km` : ""}`),
			...spend, rows, setOdometer, add("fuel"), add("service"), reminders, history, ...more, message);
	}

	async function load() {
		// An open form is left alone.
		if (card.querySelector("details[open]") || editing) return;
		try {
			book = await read();
			draw();
		} catch {
			if (!book) card.replaceChildren(element("h2", "Logbook"), element("p", "Could not load the logbook.", "muted"));
		}
	}

	/** Marks a trip for the trip log, or clears its mark. Returns the logbook as saved, or null if it could not be. */
	async function tag(start: number, value: TripTag | null): Promise<Book | null> {
		try {
			// Read first, so nothing changed elsewhere is lost.
			const current = await read();
			if (kept) return null;
			const tags = { ...current.tags };
			if (value) tags[String(start)] = value;
			else delete tags[String(start)];
			const next = { ...current, tags };
			if (!(await api("/logbook", { method: "PUT", body: JSON.stringify(next) })).ok) return null;
			book = next;
			if (card.hasChildNodes()) draw();
			return next;
		} catch { return null; }
	}
	return { card, load, tag };
}
