/**
 * What happened to the last place sent to the car. It is kept on the phone, so it survives closing the app. The relay only
 * says what is still waiting: once ours has gone, it was collected if it had no time to expire, and otherwise nobody knows.
 */
import { EXPIRY_MS } from "./expiry";

export const SENT_KEY = "brava-sent";
export interface Sent { id: string; name: string; at: number; state: "waiting" | "collected" | "replaced" | "expired" }

export function nextState(sent: Sent, waitingId: string | null, now: number): Sent["state"] {
	if (sent.state !== "waiting" || waitingId === sent.id) return sent.state;
	if (now - sent.at >= EXPIRY_MS) return "expired";
	return waitingId ? "replaced" : "collected";
}

const TEXT: Record<Sent["state"], [string, string]> = {
	waiting: ["Waiting for the car", "It collects it when it is running with internet."],
	collected: ["The car has it", "Check the car's screen to start the route."],
	replaced: ["Replaced", "Another destination was sent after this one."],
	expired: ["No longer waiting", "Over a week has passed. If the car did not get it, send it again."],
};

/** Shows the card, and returns what to call once something has been sent. */
export function sendTracker(api: (path: string) => Promise<Response>) {
	const $ = (id: string) => document.getElementById(id) as HTMLElement;
	let sent: Sent | null = null;
	try { sent = JSON.parse(localStorage.getItem(SENT_KEY) ?? "null"); } catch { /* Forgotten. */ }

	function show() {
		$("sent").hidden = !sent;
		if (!sent) return;
		const [title, detail] = TEXT[sent.state];
		$("sent").dataset.state = sent.state;
		$("sent-title").textContent = `${title}: ${sent.name}`;
		$("sent-detail").textContent = detail;
	}
	function keep(value: Sent | null) {
		sent = value;
		if (value) localStorage.setItem(SENT_KEY, JSON.stringify(value));
		else localStorage.removeItem(SENT_KEY);
		show();
	}
	async function check() {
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
	return (id: string, name: string) => keep({ id, name, at: Date.now(), state: "waiting" });
}
