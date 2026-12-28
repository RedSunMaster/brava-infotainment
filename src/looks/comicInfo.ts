import type { LookInfo } from "./types";

/** The route is printer's magenta: nothing else on the page is, and it is not taken for the red of a traffic jam. */
export const comicInfo: LookInfo = {
	name: "Comic book",
	description: "Thick ink outlines and printed dots. Your car gets speed lines, a SCREECH! when you brake hard and a WHOOSH! when you put your foot down.",
	light: "clock", route: ["#e6007e", "#ff4fa3"], pulse: null,
	sky: [{ haze: "#fff3cf", high: "#45b6f2", stars: 0 }, { haze: "#3b2c74", high: "#0d0a2b", stars: 0.5 }],
};
