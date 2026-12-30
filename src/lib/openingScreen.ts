/**
 * The opening screen (#splash in index.html) and, on the car, the boot animation that lies over the whole app until it is told to go.
 * Whatever takes the opening screen away has to say so here, or the driver keeps looking at the animation.
 */
export type OpeningEnd = "map" | "deadline" | "fault";

const GONE_EVENT = "brava-opening-screen-gone";

/** Whether the car's boot animation is still on the screen, over this whole window. */
export function animationOnTop(): boolean {
	try { return require("electron").ipcRenderer.sendSync("splash-covered") === true; } catch { return false; }
}

/** Lets the boot animation fade, once what is behind it has been drawn. */
export function letAnimationGo(why: OpeningEnd): void {
	requestAnimationFrame(() => requestAnimationFrame(() => {
		try { require("electron").ipcRenderer.send("splash-gone", why); } catch { /* Not in Electron. */ }
	}));
}

/** The opening screen is off the page. */
export function removeOpeningScreen(): void {
	document.getElementById("splash")?.remove();
	window.dispatchEvent(new Event(GONE_EVENT));
}

/** For a screen that is shown instead of the app: takes everything that lies over it away at once. */
export function endOpeningScreen(why: OpeningEnd): void {
	removeOpeningScreen();
	letAnimationGo(why);
}

/** Runs something `afterMs` after the opening screen has gone, or after `atMostMs` in any case. Returns what cancels it. */
export function afterOpeningScreen(run: () => void, afterMs: number, atMostMs: number): () => void {
	let timer = window.setTimeout(run, atMostMs);
	const gone = () => { window.clearTimeout(timer); timer = window.setTimeout(run, afterMs); };
	window.addEventListener(GONE_EVENT, gone, { once: true });
	if (!document.getElementById("splash")) gone();
	return () => { window.clearTimeout(timer); window.removeEventListener(GONE_EVENT, gone); };
}
