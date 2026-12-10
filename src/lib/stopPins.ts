/** Purple for stops: unlike the blue route and destination, the amber hazards and the red closures. */
export const STOP_COLOUR = "#7c3aed";
export const DESTINATION_COLOUR = "#2563eb";
export const REACHED_COLOUR = "#16a34a";

/** A map pin whose point is on the place. The next stop's is bigger, so it is the one the eye finds first. */
export function stopPinElement(label: string, colour: string, large: boolean): HTMLDivElement {
	const el = document.createElement("div");
	const width = large ? 68 : 48;
	// Only to look at: a touch on it is a touch on the map.
	el.style.pointerEvents = "none";
	el.style.zIndex = large ? "2" : "1";
	el.innerHTML = `<svg width="${width}" height="${width * 1.25}" viewBox="0 0 48 60" style="display:block;filter:drop-shadow(0 3px 4px rgba(0,0,0,.5))">`
		+ `<path d="M24 58C20 48 3 38 3 23a21 21 0 1 1 42 0c0 15-17 25-21 35Z" fill="${colour}" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>`
		+ `<text x="24" y="32" text-anchor="middle" font-family="system-ui,sans-serif" font-size="26" font-weight="800" fill="#fff">${label}</text></svg>`;
	return el;
}
