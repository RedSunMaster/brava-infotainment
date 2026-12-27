/** The first screen: entering the car's pairing code, and installing the app. */
import { dots } from "./dots";
import { endedPairing } from "./api";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LENGTH = 16;
/** What was typed or pasted, as the code's characters. The code never uses O, I or L, so those are read as 0 and 1. */
const clean = (text: string) => text.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(/[^0-9A-HJKMNP-TV-Z]/g, "").slice(0, LENGTH);
const grouped = (code: string) => code.match(/.{1,4}/g)?.join(" ") ?? "";

/** Set once the car has ended the pairing, so the first screen says why it is back. */
export const ENDED_KEY = "brava-pairing-ended";

interface InstallEvent extends Event { prompt: () => Promise<void> }

const installs = () => document.querySelectorAll<HTMLButtonElement>("button.install");

function offerInstall() {
	const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
	if (installed) return;
	let prompt: InstallEvent | null = null;
	window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); prompt = event as InstallEvent; installs().forEach((button) => (button.hidden = false)); });
	installs().forEach((button) => button.addEventListener("click", () => { void prompt?.prompt(); installs().forEach((each) => (each.hidden = true)); }));
	// iPhones have no install button of their own to offer.
	if (/iPhone|iPad|iPod/.test(navigator.userAgent)) document.querySelectorAll<HTMLElement>(".ios-hint").forEach((hint) => (hint.hidden = false));
}

/** `paired` is called with the 16 characters once they are accepted. `current` is the code already in use, or "". */
export function setupPairing(current: string, paired: (code: string) => void) {
	const input = $<HTMLInputElement>("code"), button = $<HTMLButtonElement>("pair-button"), error = $("pair-error"), count = $("code-count");
	let unknown = "";
	dots("BRAVA", $("wordmark") as unknown as SVGSVGElement);
	offerInstall();
	$("pair-ended").hidden = !localStorage.getItem(ENDED_KEY);

	const show = () => {
		const typed = clean(input.value);
		input.value = grouped(typed);
		count.textContent = `${typed.length} of ${LENGTH}`;
		button.disabled = typed.length !== LENGTH;
		button.textContent = typed === unknown && unknown ? "Pair anyway" : "Pair with car";
		error.textContent = "";
	};
	input.addEventListener("input", show);

	// Scanning the car's QR code opens the app with the code after the #. It still takes a tap, so a link alone pairs nothing.
	const scanned = /^#pair=([0-9A-Za-z]{16})$/.exec(location.hash)?.[1];
	if (scanned) {
		history.replaceState(null, "", location.pathname + location.search);
		const code = clean(scanned);
		if (code.length === LENGTH && !current) { input.value = code; show(); }
		else if (code.length === LENGTH && code !== current && confirm("Pair this phone with a different car? It forgets the one it has now.")) paired(code);
	}

	$("pair-form").addEventListener("submit", async (event) => {
		event.preventDefault();
		const code = clean(input.value);
		if (code.length !== LENGTH) return;
		if (code === unknown) { paired(code); return; }
		button.disabled = true;
		button.textContent = "Checking…";
		try {
			// A mistyped code would pair happily and then show nothing, so see whether a car has used this one.
			const ask = async (path: string, key: string) => {
				const response = await fetch(path, { headers: { authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(10000) });
				if (await endedPairing(response)) return "ended";
				if (!response.ok) throw new Error();
				return ((await response.json()) as Record<string, unknown>)[key];
			};
			const [stats, location] = await Promise.all([ask("/stats", "stats"), ask("/location", "location")]);
			if (stats === "ended" || location === "ended") {
				show();
				error.textContent = "The car has ended the pairing with this code. Create a new code on the car, then use that one.";
				return;
			}
			if (stats || location) { paired(code); return; }
			unknown = code;
			show();
			error.textContent = "No car has used this code yet. Check it against the car's screen. A new code can take a minute to show up.";
		} catch {
			show();
			error.textContent = "Could not reach Brava. Check your internet and try again.";
		}
	});
}
