import type { LookInfo } from "./types";

export const circuitInfo: LookInfo = {
	name: "Circuit board",
	description: "Roads are gold and copper tracks, and every building is a part: houses are resistors, capacitors, coils and LEDs, shops are relays and microcontrollers, towers are processors and fans, factories are heat sinks. Your car is a pulse of electricity that lights up the track behind it. Always dark.",
	light: "night", route: ["#ff4fd8", "#ff4fd8"], pulse: null,
	sky: [{ haze: "#0f4435", high: "#03110d", stars: 0 }, { haze: "#0a2f25", high: "#020a08", stars: 0 }],
};
