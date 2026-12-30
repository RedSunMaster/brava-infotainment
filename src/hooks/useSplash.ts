import { useEffect, useState } from "react";
import loopUrl from "../assets/boot/matrice-loop.webm";

/** The opening screen has a minimum display time and a deadline if the map cannot load. */
const MIN_SPLASH_MS = 2400;
const FADE_MS = 1100;
const MAX_SPLASH_MS = 8000;

/** Whether the car's boot animation is still on the screen, over this whole window. */
function covered(): boolean {
	try { return require("electron").ipcRenderer.sendSync("splash-covered") === true; } catch { return false; }
}

/**
 * Runs the opening screen (the Matrice end frame in index.html, the same picture the boot splash ends on): starts its gentle loop video
 * on top of the still, then fades it out when the map is ready or the deadline is reached.
 */
export function useSplash(ready: boolean): boolean {
	const [gone, setGone] = useState(() => !document.getElementById("splash"));
	// The loop's first frame is the still underneath, so it can start whenever the bundle gets here without a visible change. It is only
	// made visible once it is actually playing; with reduced motion asked for, the still simply stays.
	useEffect(() => {
		const splash = document.getElementById("splash");
		if (!splash || splash.querySelector("video") || covered()) return;
		if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
		const video = document.createElement("video");
		video.muted = true;
		video.loop = true;
		video.playsInline = true;
		video.setAttribute("aria-hidden", "true");
		video.style.opacity = "0";
		video.src = loopUrl;
		// The video is see-through, so over the still its glow would be added to the same glow underneath and the picture would jump
		// brighter. The still goes in the same frame as the video's first one appears.
		video.requestVideoFrameCallback(() => {
			video.style.opacity = "1";
			const still = document.getElementById("splash-logo");
			if (still) still.style.visibility = "hidden";
		});
		video.addEventListener("error", () => {
			video.remove();
			const still = document.getElementById("splash-logo");
			if (still) still.style.visibility = "";
		}, { once: true });
		splash.appendChild(video);
		// Chromium will not start a video-only clip while the window is hidden (as it is for a moment at start-up), so try again
		// whenever the page becomes visible. Until it plays, the identical still underneath is what shows.
		const start = () => { if (video.isConnected && video.paused) video.play().catch(() => {}); };
		start();
		document.addEventListener("visibilitychange", start);
		return () => document.removeEventListener("visibilitychange", start);
	}, []);

	useEffect(() => {
		const splash = document.getElementById("splash");
		if (!splash) return;
		const timers: number[] = [];
		timers.push(window.setTimeout(() => {
			const tell = () => { try { require("electron").ipcRenderer.send("splash-gone", ready ? "map" : "deadline"); } catch { /* Not in Electron. */ } };
			if (covered()) {
				// Out of the way at once, unseen; the animation on top fades once the map behind it has been drawn.
				splash.style.transition = "none";
				splash.style.display = "none";
				requestAnimationFrame(() => requestAnimationFrame(tell));
			} else tell();
			splash.classList.add("done");
			timers.push(window.setTimeout(() => { splash.remove(); setGone(true); }, FADE_MS + 100));
		}, Math.max(0, (ready ? MIN_SPLASH_MS : MAX_SPLASH_MS) - performance.now())));
		return () => timers.forEach(timer => window.clearTimeout(timer));
	}, [ready]);
	return gone;
}
