import { byZoom } from "../lib/streetData";
import { coasts, layeredLook, NAMES_ONLY, offlineNames, type LookLayer, type Picture, type Scene } from "./layeredLook";
import { createNeedle } from "./stitchedCar";
import { cloth, corduroy, denim, dots, felt, gingham, hem, linen, quilt, satin, seam, SEAM_HIGH, SEAM_SHADE, tape, thread, trees, zip } from "./stitchedFabric";
import type { LookStyle } from "./types";

interface Cloths {
	quilt: readonly string[]; quiltStitch: string; fold: string; stitch: string;
	park: string; wood: string; tree: string; farm: string; sand: string; business: string; campus: string; dot: string;
	water: string; shore: string; homes: readonly string[]; homeStitch: string; shadow: string;
	road: string; roadStitch: string; main: string; mainStitch: string; zip: string; teeth: string; thread: string;
}
/** Middling colours by day, so the pale roads are the lightest thing on the map. */
const DAY: Cloths = {
	quilt: ["#c9b28d", "#b9bd98", "#a9b6bf", "#d0ad94", "#bcc0a4", "#cdb99a", "#c2a9a6"], quiltStitch: "#fdf3dc", fold: "#2c2338", stitch: "#fff6e0",
	park: "#86b56b", wood: "#4f8a5b", tree: "#d3ecb6", farm: "#c0b25e", sand: "#ecd6a4", business: "#7f98bb", campus: "#d59a9a", dot: "#fff1e2",
	water: "#74bcd9", shore: "#d8f3fb", homes: ["#bb8472", "#c4a263", "#83a09a", "#a99a80"], homeStitch: "#fff0d8", shadow: "#33263a",
	road: "#fffaf0", roadStitch: "#5b78a8", main: "#ffe08a", mainStitch: "#c2572f", zip: "#5b5668", teeth: "#e4e2ea", thread: "#f01a7d",
};
/** The same cloths in a dark room. */
const NIGHT: Cloths = {
	quilt: ["#2b2840", "#232c3a", "#202a44", "#33273c", "#26303a", "#2d2b42", "#302436"], quiltStitch: "#6f6a90", fold: "#07060f", stitch: "#8a89ad",
	park: "#1f4538", wood: "#16352f", tree: "#4b8468", farm: "#3d3b2b", sand: "#4a4238", business: "#27385c", campus: "#452d44", dot: "#8d6f8e",
	water: "#0f3a66", shore: "#4d86b4", homes: ["#46323a", "#443b30", "#2c4147", "#3a3346"], homeStitch: "#776d82", shadow: "#05040c",
	road: "#6b6c80", roadStitch: "#c3c6dc", main: "#8a724f", mainStitch: "#ffe0a0", zip: "#3b3a4e", teeth: "#8f90a8", thread: "#ff3f98",
};
/** Stitch lengths, as a sewing machine is set: the faster the longer. */
const STITCH = { short: 44, middle: 64, long: 96 };

const pictures = (): Record<string, Picture> => Object.fromEntries([DAY, NIGHT].flatMap((c, night) => Object.entries({
	quilt: quilt(c.quilt, c.quiltStitch, 64), "small-quilt": quilt(c.quilt, c.quiltStitch, 32), hem: hem(c.fold, c.stitch), shore: hem(c.fold, c.shore),
	park: cloth(c.park, gingham), wood: cloth(c.wood, felt, 128, trees(c.tree)), farm: cloth(c.farm, corduroy, 64), sand: cloth(c.sand, linen, 64),
	business: cloth(c.business, denim, 64), campus: cloth(c.campus, linen, 64, dots(c.dot)), water: cloth(c.water, satin, 256, undefined, 0.5),
	...Object.fromEntries(c.homes.map((colour, i) => [`home${i}`, cloth(colour, felt, 64)])), "home-pieces": quilt(c.homes, c.homeStitch, 32),
	road: seam(c.road, c.roadStitch, 1, c.shadow), main: seam(c.main, c.mainStitch, 2, c.shadow), "road-tape": tape(c.road), "main-tape": tape(c.main), zip: zip(c.zip, c.teeth),
	...Object.fromEntries(Object.entries(STITCH).map(([name, length]) => [`thread-${name}`, thread(c.thread, length)])),
}).map(([name, picture]) => [night ? `${name}-night` : name, picture])));

const MAIN = ["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link"];
/** Pixels to a metre at zoom 22. */
const PIXELS_AT_22 = 73.3;
/** How wide a road's tape is, by zoom: a set width far out, so the main roads show, and its own width in metres close by (a little more than the real road, for the stitches). `share` is how much of that is wanted close by, and `extra` how many pixels more. */
export function tapeWide({ data }: Scene, share = 1, extra = 0): unknown[] {
	const kinds = (motorway: number, primary: number, secondary: number, street: number, service: number, by = 1) => ["+", extra, ["*", by, ["match", data.roadKind,
		["motorway", "trunk"], motorway, "primary", primary, ["secondary", "tertiary"], secondary, ["motorway_link", "trunk_link", "primary_link"], secondary, "service", service, street]]];
	const near = (zoom: number) => kinds(19, 17, 15, 12.5, 7, share * PIXELS_AT_22 * 2 ** (zoom - 22));
	return ["interpolate", ["exponential", 2], ["zoom"], 5, kinds(1.8, 1, 0.5, 0.3, 0), 10, kinds(3.6, 2.8, 1.8, 0.8, 0.2), 13, kinds(7, 6.2, 5, 2.8, 1.1), 14, kinds(7.5, 6.6, 5.4, 4, 2), 15, near(15), 22, near(22)];
}

function layers(scene: Scene): LookLayer[] {
	const { data, dark } = scene, c = dark ? NIGHT : DAY, picture = (name: string) => scene.picture(dark ? `${name}-night` : name);
	const streets = (part: { "source-layer": string; filter: unknown }) => ({ source: "streets", ...part });
	const fill = (rest: Record<string, unknown>) => ({ "fill-emissive-strength": 1, ...rest }), line = (rest: Record<string, unknown>) => ({ "line-emissive-strength": 1, ...rest });
	const kinds = [["sand", data.sand], ["wood", data.woods], ["park", data.parks], ["farm", data.farms], ["campus", data.campuses], ["business", data.business]] as const;
	const patches = { "source-layer": data.parks["source-layer"], filter: ["any", ...kinds.map(([, part]) => part.filter)] };
	const smooth = { "line-join": "round", "line-cap": "round" };
	// The download runs a whole neighbourhood's buildings together, so there they are all cut from one cloth of many pieces.
	const home = scene.offline ? picture("home-pieces") : ["match", ["%", ["to-number", ["id"], 0], c.homes.length], ...c.homes.slice(1).flatMap((_, i) => [i + 1, picture(`home${i + 1}`)]), picture("home0")];
	const homes = { type: "fill", ...streets(data.buildings), minzoom: 14.5 };
	const main = ["match", data.roadKind, MAIN, true, false];
	// The layers of a road that say the same but for their paint share one set of shapes. The seams end square: a round end of a pattern is a blur.
	const road = { type: "line", ...streets(data.roads), minzoom: 5, layout: { ...smooth, "line-sort-key": ["case", main, 1, 0] } };
	const sewn = { type: "line", layout: { "line-join": "round", "line-cap": "butt" }, paint: line({
		"line-pattern": ["step", ["get", "speed"], picture("thread-short"), 7, picture("thread-middle"), 17, picture("thread-long")],
		"line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 5, 6, 12, 9, 14, 12, 16.5, 21, 18, 33, 20, 60],
	}) };
	// Not smoothed, which would draw every one of them a second time: their hems lie over the edges.
	const covering = (name: unknown) => fill({ "fill-pattern": name, "fill-antialias": false });
	const { far, near } = coasts(scene, [
		{ id: "water", type: "fill", ...streets(data.water), paint: covering(picture("water")) },
		{ id: "shore", type: "line", ...streets(data.water), layout: { "line-join": "round" }, paint: line({ "line-pattern": picture("shore"), "line-width": byZoom(1, 1.5, 5, 2.4, 10, 3.6, 13, 7, 16, 8, 19, 15), "line-offset": byZoom(1, 0.7, 5, 1.2, 10, 1.8, 13, 3.5, 16, 4, 19, 7.5) }) },
	], covering(picture("small-quilt")));
	return [
		{ id: "quilt", type: "background", paint: { "background-pattern": ["step", ["zoom"], picture("small-quilt"), 9, picture("quilt")], "background-emissive-strength": 1 } },
		...far,
		{ id: "patches", type: "fill", ...streets(patches), layout: { "fill-sort-key": ["case", ...kinds.slice(3).flatMap(([, part], i) => [part.filter, i]), 9] }, paint: covering(["case", ...kinds.flatMap(([name, part]) => [part.filter, picture(name)]), picture("park")]) },
		{ id: "hems", type: "line", ...streets({ ...patches, filter: ["any", ...kinds.filter(([name]) => name !== "wood").map(([, part]) => part.filter)] }), minzoom: 12.5, layout: { "line-join": "round" }, paint: line({ "line-pattern": picture("hem"), "line-width": byZoom(12.5, 3, 15, 5, 17, 11, 19, 16), "line-offset": byZoom(12.5, 1.5, 15, 2.5, 17, 5.5, 19, 8), "line-opacity": byZoom(12.5, 0, 13.5, 1) }) },
		...near,
		{ id: "streams", type: "line", ...streets(data.streams), minzoom: 11, layout: smooth, paint: line({ "line-color": c.water, "line-width": byZoom(11, 0.8, 15, 3, 18, 9) }) },
		{ id: "borders", type: "line", source: "world", ...data.borders, maxzoom: 8, paint: line({ "line-color": c.stitch, "line-width": 1.6, "line-dasharray": [3, 2], "line-opacity": byZoom(6, 0.9, 8, 0) }) },
		{ ...homes, id: "home-shadows", paint: fill({ "fill-color": c.shadow, "fill-antialias": false, "fill-translate": byZoom(14.5, ["literal", [0.5, 1]], 18, ["literal", [3, 5]]), "fill-opacity": byZoom(14.5, 0, 15.2, 0.4) }) },
		{ ...homes, id: "homes", paint: fill({ "fill-pattern": home, "fill-opacity": byZoom(14.5, 0, 15.2, 1) }) },
		{ id: "home-stitches", type: "line", ...streets(data.buildings), minzoom: 16.7, paint: line({ "line-color": c.homeStitch, "line-width": byZoom(16.7, 1, 19, 2.4), "line-offset": byZoom(16.7, 2.2, 19, 6), "line-dasharray": [3, 2.2], "line-opacity": byZoom(16.7, 0, 16.9, 0.75) }) },
		{ id: "zips", type: "line", ...streets(data.rails), minzoom: 11, paint: line({ "line-pattern": picture("zip"), "line-width": byZoom(11, 1.4, 14, 2.6, 17, 6, 19, 16) }) },
		{ ...road, id: "road-shadows", paint: line({ "line-color": c.shadow, "line-width": tapeWide(scene, 1, 2.6), "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.35, 10, 0.45, 13, 0.38, 14, 0.5, 14.1, 0] }) },
		{ ...road, id: "seams", minzoom: 14, layout: { ...road.layout, "line-cap": "butt" }, paint: line({ "line-pattern": ["case", main, picture("main"), picture("road")], "line-width": tapeWide(scene, SEAM_HIGH / (SEAM_HIGH - 2 * SEAM_SHADE)) }) },
		{ ...road, id: "tapes", paint: line({ "line-pattern": ["case", main, picture("main-tape"), picture("road-tape")], "line-width": tapeWide(scene, 0.6) }) },
		{ id: "tacking", type: "line", ...streets({ ...data.roads, filter: ["all", data.roads.filter, main] }), minzoom: 6, maxzoom: 14.5, paint: line({ "line-color": c.mainStitch, "line-width": byZoom(6, 0.7, 10, 1.2, 14, 1.8), "line-dasharray": [3.5, 2.5], "line-opacity": byZoom(6, 0, 8, 1, 13.8, 1, 14.5, 0) }) },
		{ ...sewn, id: "trail", source: "trail" },
		{ ...sewn, id: "trail-end", source: "trail-end" },
	];
}

export const stitched: LookStyle = {
	// The names on the water are written in a darker shade of this, which is all it is for: the style's own water covers the map's.
	...layeredLook({ id: "stitched", settings: ({ dark }) => ({ ...NAMES_ONLY, colorWater: "#3899dc", ...offlineNames(dark ? { road: "#eeeaf6", water: "#a9d4f0", edge: "#14121f" } : { road: "#3a2f3f", water: "#1f5f86", edge: "#fff6e2" }) }), layers, pictures }),
	createCar: createNeedle,
};
