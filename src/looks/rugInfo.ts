import type { LookInfo } from "./types";

export const rugInfo: LookInfo = {
	name: "Play rug",
	description: "The road carpet from the floor of a child's bedroom: fuzzy green pile, fat grey roads, printed houses and ponds. Your car is a scuffed toy. The room goes dark at night.",
	light: "clock", route: ["#ff2d95", "#ff5cae"], pulse: "#fff3c4",
	// The bedroom: a warm wall by day, and by night the dark with a few glowing stars stuck on the ceiling.
	sky: [{ haze: "#f3e6cd", high: "#a9d3ea", stars: 0 }, { haze: "#161d33", high: "#090c18", stars: 0.35 }],
};
