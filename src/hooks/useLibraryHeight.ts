import { useLayoutEffect, useState, type RefObject } from "react";

/** Room left under the status bar. */
const STATUS_BAR = 56;
/** While navigating, at least this much map stays visible between the guidance and the library. */
const MAP_STRIP = 320;

/**
 * How tall the open music library can be. Parked or just driving it takes the whole screen above the dock; while navigating it starts
 * below the guidance and a strip of map. With the on-screen keyboard up, the strip goes and the library keeps its foot above the keys.
 */
export function useLibraryHeight(ref: RefObject<HTMLElement | null>, open: boolean, navigating: boolean, keyboard: boolean) {
	const [size, setSize] = useState({ height: 600, lift: 0 });
	useLayoutEffect(() => {
		const panel = ref.current?.closest<HTMLElement>("#dashboard-panel");
		if (!open || !panel) return;
		const top = document.querySelector<HTMLElement>("[data-top-overlay]");
		const signs = () => document.querySelector<HTMLElement>("[data-speed-overlay]")?.offsetHeight ?? 0;
		const measure = () => {
			const bottom = panel.getBoundingClientRect().bottom;
			const from = navigating && top ? top.getBoundingClientRect().bottom : STATUS_BAR;
			const strip = navigating && !keyboard ? Math.max(MAP_STRIP, signs()) : signs();
			const keys = Math.min(500, Math.max(320, window.innerHeight * 0.26));
			const height = Math.round(Math.max(420, bottom - from - strip - 28));
			const lift = keyboard ? Math.round(Math.max(0, bottom - 12 - (window.innerHeight - keys))) : 0;
			setSize(old => (old.height === height && old.lift === lift ? old : { height, lift }));
		};
		measure();
		const observer = new ResizeObserver(measure);
		for (const element of [top, panel.parentElement]) if (element) observer.observe(element);
		window.addEventListener("resize", measure);
		return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
	}, [ref, open, navigating, keyboard]);
	return size;
}
