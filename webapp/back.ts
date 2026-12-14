/**
 * Makes the phone's Back button step back through the app instead of leaving it. Each thing open over the home screen
 * (another tab, a trip, the search, a chosen place) holds one history entry. Kept free of imports so it can be tested.
 */
export interface BackWindow {
	history: { pushState: (data: unknown, unused: string) => void; go: (delta: number) => void };
	addEventListener: (type: "popstate", listener: () => void) => void;
}

/** `depth` is how many things are open, and `back` closes exactly the top one. Returns what to call when that changes. */
export function backStack(win: BackWindow, depth: () => number, back: () => void): () => void {
	let pushed = 0;
	/** Waiting for our own history.go to arrive. */
	let moving = false;
	function sync() {
		if (moving) return;
		const want = depth();
		while (pushed < want) win.history.pushState({ brava: ++pushed }, "");
		if (pushed > want) {
			const by = want - pushed;
			pushed = want;
			moving = true;
			win.history.go(by);
		}
	}
	win.addEventListener("popstate", () => {
		if (moving) { moving = false; sync(); return; }
		if (!pushed) return;
		pushed--;
		back();
		sync();
	});
	return sync;
}
