import { useLayoutEffect, useState } from "react";

export interface ListPlace { top: number; left: number; right: number; maxHeight: number }

/** Never squeezed smaller than this (a header and two messages), whatever else is open. */
const MIN_HEIGHT = 320;
/** Left between the list and the music card or speed signs below it. */
const GAP = 16;

/**
 * Where the phone's notification list goes: straight below everything at the top of the screen (the map buttons, or while
 * navigating the turn and its lanes, the arrival time, mute, recentre and End) and above the music and speed signs. The top
 * overlay's side padding already keeps clear of a dock at the left or right edge, so the list lines up with it.
 */
export function phoneListPlace(overlay: { bottom: number; paddingLeft: number; paddingRight: number }, footerTop: number): ListPlace {
	const top = Math.round(overlay.bottom);
	return { top, left: overlay.paddingLeft, right: overlay.paddingRight, maxHeight: Math.max(MIN_HEIGHT, Math.round(footerTop - top - GAP)) };
}

/** Keeps the list's place in step while it is open: lane arrows or a longer road name make the turn card taller at any moment. */
export function usePhoneListPlace(open: boolean): ListPlace {
	// The place on the idle screen with a dock along the bottom, for the one render before it is measured (never painted).
	const [place, setPlace] = useState<ListPlace>({ top: 196, left: 24, right: 24, maxHeight: 1200 });
	useLayoutEffect(() => {
		const overlay = document.querySelector<HTMLElement>("[data-top-overlay]");
		if (!open || !overlay) return;
		const footer = document.querySelector<HTMLElement>("[data-dock]");
		const measure = () => {
			const padding = getComputedStyle(overlay);
			const next = phoneListPlace({ bottom: overlay.getBoundingClientRect().bottom, paddingLeft: parseFloat(padding.paddingLeft) || 0, paddingRight: parseFloat(padding.paddingRight) || 0 }, footer?.getBoundingClientRect().top ?? window.innerHeight);
			setPlace(old => (old.top === next.top && old.left === next.left && old.right === next.right && old.maxHeight === next.maxHeight ? old : next));
		};
		measure();
		const observer = new ResizeObserver(measure);
		for (const element of [overlay, footer]) if (element) observer.observe(element);
		// Moving the dock from one side to the other swaps the overlay's padding (its class) without changing any size.
		const restyled = new MutationObserver(measure);
		restyled.observe(overlay, { attributes: true, attributeFilter: ["class", "style"] });
		window.addEventListener("resize", measure);
		return () => { observer.disconnect(); restyled.disconnect(); window.removeEventListener("resize", measure); };
	}, [open]);
	return place;
}
