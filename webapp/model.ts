/** The 3D tab: the car to walk around in, which is a site of its own at /3d/ (see build.js), shown in a frame. Anyone may see it. */
const PATH = "/3d/";
/** It takes a lot of a phone's memory, so it goes once it has been out of sight for this long. */
const KEEP_MS = 60000;

export function carModel(view: HTMLElement, note: HTMLElement, retry: HTMLElement) {
	let frame: HTMLIFrameElement | null = null;
	let timer = 0;
	/** Counts the attempts, so one that is overtaken shows nothing. */
	let attempt = 0;
	const say = (message: string, again = false) => { note.textContent = message; note.hidden = !message; retry.hidden = !again; };
	return {
		async open() {
			window.clearTimeout(timer);
			if (frame) return;
			const mine = ++attempt;
			say("Loading…");
			// Asked for first: a frame that fails shows the browser's own error page.
			const found = await fetch(PATH, { signal: AbortSignal.timeout(10000) }).then((response) => response.ok, () => false);
			if (mine !== attempt) return;
			if (!found) { say("Could not load the 3D car. Check your internet.", true); return; }
			say("");
			frame = document.createElement("iframe");
			frame.title = "The car in 3D";
			frame.src = PATH;
			view.append(frame);
		},
		close() {
			attempt++;
			window.clearTimeout(timer);
			timer = window.setTimeout(() => { frame?.remove(); frame = null; }, KEEP_MS);
		},
	};
}
