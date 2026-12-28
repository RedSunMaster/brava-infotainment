/** How the circuit board's parts (circuitParts.ts) are put on the map: their source, and the layers they are drawn with. */
import mapboxgl, { type SourceSpecification } from "mapbox-gl";
import { byZoom, streetData } from "../lib/streetData";
import { partsProgram } from "./circuitParts";
import type { LookLayer, Scene } from "./layeredLook";

const PROVIDER = "brava-parts";
/** Plain chips stand in for the parts until here. Mapbox leaves the smaller houses out of its tiles below 15, where one is a few pixels long. */
export const PARTS_FROM = 15, PARTS_WHOLE = 15.6;
/** Garages, sheds, legs and print come with the tiles of this zoom (see `near` in circuitParts.ts): there is little to see of them before it. */
const CLOSE = 16;

let given: boolean | undefined;
/** Gives Mapbox's workers the program that makes the parts. False if this Mapbox cannot take one: then the buildings stay plain chips. */
export function partsReady(): boolean {
	if (given !== undefined) return given;
	try {
		// (The address is kept for good: every map asks for it again.)
		mapboxgl.addTileProvider(PROVIDER, URL.createObjectURL(new Blob([partsProgram()], { type: "text/javascript" })));
		given = true;
	} catch (cause) { given = false; console.warn("The circuit board's buildings stay plain chips:", cause); }
	return given;
}
/** Whether an error of the map says that its workers could not load the program. The buildings are plain chips from then on. */
export function partsLost(message = ""): boolean {
	if (!given || !/tile ?provider\b.*brava-parts/i.test(message)) return false;
	console.warn("The circuit board's buildings go back to plain chips:", message);
	given = false;
	return true;
}
/** Tiles of parts are asked for at the address of the street tiles they are made from. */
export function partsSource(offline: boolean): SourceSpecification {
	const { sources, source } = streetData(offline), { tiles } = sources[source] as { tiles?: string[] };
	return { type: "vector", provider: PROVIDER, url: "brava:parts", offline, street: tiles?.[0] ?? "mapbox://tiles/mapbox.mapbox-streets-v8/{z}/{x}/{y}.vector.pbf" } as unknown as SourceSpecification;
}

type Colours = Record<string, string>;
/** Near, and far off, where the bright metal sinks into the board so that a whole suburb does not glitter. The night is dimmer than the smallest street. */
export const DAY: Colours = {
	res: "#272d32", cap: "#8a7058", tant: "#a8762c", bar: "#4e2d10", tin: "#9ba6a7", ic: "#2b3238", alutop: "#a3adae", frame: "#343b40", dot: "#6d787e", ceramic: "#372f4e", goldlid: "#836735", pcb: "#17463a", lid: "#6c777b", lidtop: "#828d90",
	lidsheen: "#8c979a", pin: "#b8924a", can: "#525d60", cantop: "#66716f", cansheen: "#707b79", base: "#22282c", alu: "#8f9a9b", stripe: "#262b30",
ferrite: "#363d42", copper: "#a4622f", winding: "#54300f", glass: "#93401d", band: "#a9b1b1", cream: "#a5a190", red: "#84261d", redlit: "#d4584c", green: "#1f7043", greenlit: "#69d98a", amber: "#96661a", amberlit: "#f5bd55",
leg: "#b3bdbc", pad: "#b8924a", hole: "#0a1512", steel: "#868f8f", blue: "#1f4a94", bluetop: "#2a5cab", brass: "#b39242", slot: "#101416", mod: "#22344f", brick: "#8f3027", core: "#4c5357", tape: "#b18f2e", lcd: "#7d9440", window: "#59707f", blade: "#474f55", fin: "#8b9595",
}, NIGHT: Colours = {
	res: "#1b2024", cap: "#54473a", tant: "#73501d", bar: "#331d0a", tin: "#5c6767", ic: "#1e2327", alutop: "#646e6e", frame: "#252a2e", dot: "#4c5459", ceramic: "#282239", goldlid: "#5f4a26", pcb: "#123a30", lid: "#424b4e", lidtop: "#4e585b",
	lidsheen: "#556063", pin: "#7d6330", can: "#343d3f", cantop: "#404a49", cansheen: "#465050", base: "#171b1e", alu: "#566060", stripe: "#1a1e21",
ferrite: "#24292c", copper: "#6e4220", winding: "#36200b", glass: "#5e2912", band: "#666d6d", cream: "#646257", red: "#621b14", redlit: "#c4483c", green: "#16502f", greenlit: "#47a866", amber: "#624211", amberlit: "#c08f38",
leg: "#79837f", pad: "#7d6330", hole: "#060d0b", steel: "#505858", blue: "#163669", bluetop: "#1f4480", brass: "#75602c", slot: "#0a0d0e", mod: "#18263a", brick: "#5d211b", core: "#33393c", tape: "#735d1f", lcd: "#4d5c29", window: "#394852", blade: "#2f353a", fin: "#545c5c",
};
const FAR_DAY: Colours = { tin: "#66726f", leg: "#66726f", pad: "#7a6635", cap: "#5f5344", tant: "#7a5a2a", lid: "#566265", lidtop: "#667174", lidsheen: "#6c777a", cantop: "#535e5d", cansheen: "#586362", goldlid: "#665330", steel: "#5f6968", fin: "#5f6968", alu: "#66716f", cream: "#6d6c61", band: "#6f7877", copper: "#744a2a", glass: "#6b3520", blue: "#1b3866", bluetop: "#214577", tape: "#7a652b", brass: "#7a6635", lcd: "#5c6c36", redlit: "#8f3a31", greenlit: "#4c9c65", amberlit: "#b58a3e" };
const FAR_NIGHT: Colours = { tin: "#404b49", leg: "#404b49", pad: "#504323", cap: "#3f3830", tant: "#54401f", lid: "#374143", lidtop: "#414b4e", lidsheen: "#454f52", cantop: "#374140", cansheen: "#3b4544", goldlid: "#46391f", steel: "#3d4645", fin: "#3d4645", alu: "#414b4a", cream: "#46453e", band: "#474e4d", copper: "#4c311c", glass: "#442215", blue: "#122544", bluetop: "#172e50", tape: "#50431d", brass: "#504323", lcd: "#3b4623", redlit: "#64271f", greenlit: "#336b45", amberlit: "#7d5f2b" };
const INK_DAY: Colours = { white: "#dfe6e2", grey: "#9aa5a8", dark: "#1c1710", etch: "#3d474a" }, INK_NIGHT: Colours = { white: "#a7b0ac", grey: "#737e81", dark: "#0e0b07", etch: "#23292b" };
const colour = (of: Colours) => ["match", ["get", "c"], ...Object.entries(of).reduce<string[]>((all, pair) => all.concat(pair), []), "#272d32"];

/** So many metres high (from the data), at every zoom, for words and pictures. Mapbox takes their size only up to 255 pixels at the stops on either side of the zoom. */
const letters = (size: unknown) => ["interpolate", ["exponential", 2], ["zoom"], ...[15, 16, 17, 18, 19, 20].reduce<unknown[]>((all, zoom) => all.concat([zoom, ["*", size, 73.3 / 2 ** (22 - zoom)]]), [])];
/** How many metres of a shield can's holes the picture of them shows for each pixel: see `holes` in circuitPictures.ts. */
const HOLES_HIGH = 48;
/** Smaller print than this many metres waits until the next zoom. */
const PLAIN_TO_READ = 4;

/** The shadows go beneath the roads and the solid parts above them, so that a part hides the lane behind it. */
export function partsLayers({ dark, offline, picture }: Scene): { under: LookLayer[]; over: LookLayer[] } {
	const from = { source: "parts", minzoom: PARTS_FROM }, /** Over the traffic: see `SOLIDS`. */ solid = { metadata: { solid: true } };
	const near = dark ? NIGHT : DAY, far = { ...near, ...(dark ? FAR_NIGHT : FAR_DAY) };
	return { under: [
		// Plain dark ground rather than a see-through black, which would be twice as dark where two shadows meet.
		{ ...from, id: "shade", type: "fill", "source-layer": "shade", paint: { "fill-color": dark ? "#04130e" : "#061c15", "fill-antialias": false, "fill-opacity": byZoom(15.2, 0, 16, 1), "fill-emissive-strength": 1 } },
	], over: [
		// Every piece is a solid with its own foot and top. At full emissive strength Mapbox still shades the sides by where they face, whatever the time of day.
		{ ...from, ...solid, id: "parts", type: "fill-extrusion", "source-layer": "face", paint: {
			"fill-extrusion-color": byZoom(PARTS_FROM + 0.2, colour(far), 16.6, colour(near)), "fill-extrusion-base": ["get", "b"], "fill-extrusion-height": ["get", "h"],
			// They rise out of the board as you come closer. (Fading in would draw everything twice.)
			"fill-extrusion-vertical-scale": byZoom(PARTS_FROM, 0.3, CLOSE, 1), "fill-extrusion-emissive-strength": 1, "fill-extrusion-cast-shadows": false,
		} },
		// Points with an angle, not words along a line: those Mapbox places again, letter by letter, on every frame.
		{ ...from, ...solid, id: "print", type: "symbol", "source-layer": "print", minzoom: CLOSE, filter: ["any", [">=", ["get", "s"], PLAIN_TO_READ], [">=", ["zoom"], 17]], layout: {
			"text-field": ["get", "t"], "text-font": [offline ? "Noto Sans Medium" : "DIN Pro Medium"], "text-size": letters(["get", "s"]), "text-line-height": 1.1, "text-max-width": 99, "text-rotate": ["get", "a"],
			// Mapbox's own house numbers come at 17, and are worth more than a resistor's.
			"text-rotation-alignment": "map", "text-pitch-alignment": "map", "text-allow-overlap": ["step", ["zoom"], true, 17, false], "text-ignore-placement": true, "text-padding": 0,
			"icon-image": ["match", ["get", "c"], "holes", picture("holes"), ""], "icon-size": letters(["/", ["get", "s"], HOLES_HIGH]), "icon-rotate": ["get", "a"], "icon-rotation-alignment": "map", "icon-pitch-alignment": "map",
			"icon-allow-overlap": true, "icon-ignore-placement": true, "icon-padding": 0,
		}, paint: { "text-color": colour(dark ? INK_NIGHT : INK_DAY), "text-opacity": byZoom(CLOSE, 0, CLOSE + 0.4, 1), "icon-opacity": byZoom(CLOSE, 0, CLOSE + 0.4, 1), "text-emissive-strength": 1, "icon-emissive-strength": 1, "symbol-z-offset": ["get", "z"] } },
	] };
}
