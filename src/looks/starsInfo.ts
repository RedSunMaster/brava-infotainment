import type { LookInfo } from "./types";

export const starsInfo: LookInfo = {
	name: "Constellations",
	description: "The night sky. Towns are stars, roads are the lines that join them, and the ones you drive often turn to gold. Your car is a comet, and its tail grows with your speed.",
	// The green of the southern lights: blue is the roads, gold the ones driven before, white the comet.
	light: "night", route: ["#2ff5a0", "#25d98c"], pulse: null,
	sky: [{ haze: "#1c2456", high: "#0a0d2a", stars: 0.9 }, { haze: "#141a42", high: "#070920", stars: 0.8 }],
};
