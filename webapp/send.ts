/**
 * What happened to the last place sent to the car. It is kept on the phone, so it survives closing the app. The relay only
 * says what is still waiting: once ours has gone, it was collected if it had no time to expire, and otherwise nobody knows.
 * With no signal it waits on the phone instead, and is sent once the app can reach the relay.
 */
import { EXPIRY_MS } from "./expiry";
import type { Api } from "./api";

export const SENT_KEY = "brava-sent";
/** `body` is what is still to be sent, while the state is "queued". */
export interface Sent { id: string; name: string; at: number; state: "waiting" | "collected" | "replaced" | "expired" | "queued" | "unsent"; body?: string }

export function nextState(sent: Sent, waitingId: string | null, now: number): Sent["state"] {
	if (sent.state !== "waiting" || waitingId === sent.id) return sent.state;
	if (now - sent.at >= EXPIRY_MS) return "expired";
	return waitingId ? "replaced" : "collected";
}

const TEXT: Record<Sent["state"], [string, string]> = {
	// Right for every car: until it has said that it can show one during a trip, it may be on a version that cannot.
	waiting: ["Waiting for the car", "It shows up on the car's screen when the car is running with internet. If it is on a trip, that is once the trip ends."],
	collected: ["The car has it", "The driver decides on the car's screen."],
	replaced: ["Replaced", "Another destination was sent after this one."],
	expired: ["No longer waiting", "Over a week has passed. If the car did not get it, send it again."],
	queued: ["Waiting for signal", "Brava sends it once this phone is online, while the app is open. Dismiss to cancel."],
	unsent: ["Not sent", "It waited too long. Send it again."],
};

/** What the card says. `offersOnTrip`: the car shows it during a trip too, where it stays until the driver answers. */
export function sentText({ state, name }: Sent, offersOnTrip: boolean): { title: string; detail: string } {
	const [title, detail] = TEXT[state];
	return { title: `${title}: ${name}`, detail: state === "waiting" && offersOnTrip ? "It shows up on the car's screen when the car is running with internet, and waits there for the driver to answer." : detail };
}

/** Shows the card, and returns what to call once something has been sent, or could not be for lack of signal. `offersOnTrip`: see sentText. */
export function sendTracker(api: Api, offersOnTrip: () => boolean) {
	const $ = (id: string) => document.getElementById(id) as HTMLElement;
	let sent: Sent | null = null;
	try { sent = JSON.parse(localStorage.getItem(SENT_KEY) ?? "null"); } catch { /* Forgotten. */ }

	function show() {
		$("sent").hidden = !sent;
		if (!sent) return;
		const { title, detail } = sentText(sent, offersOnTrip());
		$("sent").dataset.state = sent.state;
		$("sent-title").textContent = title;
		$("sent-detail").textContent = detail;
	}
	function keep(value: Sent | null) {
		sent = value;
		if (value) localStorage.setItem(SENT_KEY, JSON.stringify(value));
		else localStorage.removeItem(SENT_KEY);
		show();
	}
	let flushing = false;
	async function flush() {
		const asked = sent;
		if (flushing || !asked || asked.state !== "queued") return;
		if (Date.now() - asked.at >= EXPIRY_MS) { keep({ ...asked, state: "unsent", body: undefined }); return; }
		flushing = true;
		try {
			const response = await api("/destination", { method: "PUT", body: asked.body });
			// Dismissed or replaced while it was on its way.
			if (sent !== asked) return;
			if (response.ok) keep({ id: ((await response.json()) as { id: string }).id, name: asked.name, at: Date.now(), state: "waiting" });
			else if (response.status < 500) keep({ ...asked, state: "unsent", body: undefined });
		} catch { /* Still no signal. */ } finally { flushing = false; }
	}
	async function check() {
		await flush();
		const asked = sent;
		if (!asked || asked.state !== "waiting") return;
		try {
			const response = await api("/destination");
			if (!response.ok) return;
			const { destination } = (await response.json()) as { destination: { id: string } | null };
			if (sent !== asked) return;
			const state = nextState(asked, destination?.id ?? null, Date.now());
			if (state !== asked.state) keep({ ...asked, state });
		} catch { /* Asked again shortly. */ }
	}
	$("sent-close").addEventListener("click", () => keep(null));
	show();
	void check();
	window.setInterval(() => void check(), 5000);
	window.addEventListener("online", () => void check());
	return {
		/** What the car says it can do may have changed. */
		refresh: show,
		sent: (id: string, name: string) => keep({ id, name, at: Date.now(), state: "waiting" }),
		queue: (body: string, name: string) => keep({ id: "", name, at: Date.now(), state: "queued", body }),
	};
}
