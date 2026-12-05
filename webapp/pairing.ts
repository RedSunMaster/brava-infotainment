/** The first screen: entering the car's pairing code, and installing the app. */
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LENGTH = 16;
const LETTERS: Record<string, string[]> = {
	B: ["XXXX.", "X...X", "X...X", "XXXX.", "X...X", "X...X", "XXXX."],
	R: ["XXXX.", "X...X", "X...X", "XXXX.", "X.X..", "X..X.", "X...X"],
	A: [".XXX.", "X...X", "X...X", "XXXXX", "X...X", "X...X", "X...X"],
	V: ["X...X", "X...X", "X...X", "X...X", "X...X", ".X.X.", "..X.."],
};

/** What was typed or pasted, as the code's characters. The code never uses O, I or L, so those are read as 0 and 1. */
const clean = (text: string) => text.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(/[^0-9A-HJKMNP-TV-Z]/g, "").slice(0, LENGTH);
const grouped = (code: string) => code.match(/.{1,4}/g)?.join(" ") ?? "";

function wordmark(svg: Element) {
	[..."BRAVA"].forEach((letter, i) => LETTERS[letter].forEach((row, y) => [...row].forEach((value, x) => {
		const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
		dot.setAttribute("cx", String(i * 6 + x + 0.5));
		dot.setAttribute("cy", String(y + 0.5));
		dot.setAttribute("r", "0.38");
		dot.setAttribute("class", value === "X" ? "lit" : "off");
		svg.append(dot);
	})));
}

interface InstallEvent extends Event { prompt: () => Promise<void> }

function offerInstall() {
	const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
	if (installed) return;
	let prompt: InstallEvent | null = null;
	window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); prompt = event as InstallEvent; $("install").hidden = false; });
	$("install").addEventListener("click", () => { void prompt?.prompt(); $("install").hidden = true; });
	// iPhones have no install button of their own to offer.
	if (/iPhone|iPad|iPod/.test(navigator.userAgent)) $("ios-hint").hidden = false;
}

/** `paired` is called with the 16 characters once they are accepted. */
export function setupPairing(paired: (code: string) => void) {
	const input = $<HTMLInputElement>("code"), button = $<HTMLButtonElement>("pair-button"), error = $("pair-error"), count = $("code-count");
	let unknown = "";
	wordmark($("wordmark"));
	offerInstall();

	const show = () => {
		const typed = clean(input.value);
		input.value = grouped(typed);
		count.textContent = `${typed.length} of ${LENGTH}`;
		button.disabled = typed.length !== LENGTH;
		button.textContent = typed === unknown && unknown ? "Pair anyway" : "Pair with car";
		error.textContent = "";
	};
	input.addEventListener("input", show);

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
				if (!response.ok) throw new Error();
				return ((await response.json()) as Record<string, unknown>)[key];
			};
			const [stats, location] = await Promise.all([ask("/stats", "stats"), ask("/location", "location")]);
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
