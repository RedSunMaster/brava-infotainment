import type { LookInfo } from "./types";

export const lavaInfo: LookInfo = {
	name: "Lava",
	description: "The floor is lava. Roads are safe stone, water is molten rock, and the edges of the road flare up as you go faster. Your car is a little rock buggy.",
	light: "night", route: ["#4de1ff", "#4de1ff"], pulse: "#ffb703",
	sky: [{ haze: "#5e1c08", high: "#1c0604", stars: 0.15 }, { haze: "#2c0c05", high: "#0c0302", stars: 0.3 }],
};
