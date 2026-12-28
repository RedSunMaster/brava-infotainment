/**
 * The play rug's printing: its colours by day and with the bedroom light off, and the pictures its patterns are made of. The pictures
 * are plain pixels, worked out here, and everything in them wraps round the edges, so they repeat with no seams.
 */
import type { Picture } from "./layeredLook";

export type Rgb = readonly [number, number, number];
export const rgb = (hex: string): Rgb => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const hex = (colour: Rgb): string => `#${colour.map(part => Math.round(Math.max(0, Math.min(255, part))).toString(16).padStart(2, "0")).join("")}`;
export const mix = (a: Rgb, b: Rgb, much: number): Rgb => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * much) as unknown as Rgb;

/** The cheerful colours the houses are printed in, a little faded. No pink, which is the route, and no sky blue, which is water. */
export const HOUSES = ["#db6a5e", "#8187d2", "#f1c766", "#f1e6cb", "#e99a5b", "#62b19b", "#b98a7b"] as const;
const DAY = {
	ground: "#82b765", park: "#66a552", wood: "#579648", tree: "#3f8742", leaf: "#5fa755", trunk: "#2f6f38", field: "#a3c162", sand: "#ecd9a0", yard: "#a9bf83", campus: "#c5bf86",
	water: "#55a9dc", ripple: "#8fcdee", rim: "#d8eff7",
	edge: "#f6eed9", road: "#747880", dash: "#ffffff", sleeper: "#9a6b43", rail: "#e3dccb", outline: "#fbf5e4", roof: "#7c4a3d", door: "#4d6f8f",
};
export type Ink = keyof typeof DAY;
export type Inks = Record<Ink, string> & { houses: readonly string[] };
/** The same print with only the light from the hall: everything darker and a little bluer, but no colour gone. */
export const inTheDark = (colour: string, light = 0.42): string => hex(mix(rgb(colour), [30, 44, 92], 0.16).map(part => part * light) as unknown as Rgb);
/** By night the roads and their edges stay a step brighter than the ground, so they still lead the eye. */
const LIT: Partial<Record<Ink, number>> = { ground: 0.43, road: 0.76, edge: 0.7, dash: 0.86, outline: 0.42, rim: 0.5, rail: 0.5 };
const NIGHT = Object.fromEntries(Object.entries(DAY).map(([name, colour]) => [name, inTheDark(colour, LIT[name as Ink] ?? 0.46)])) as Record<Ink, string>;
export const inks = (dark: boolean): Inks => dark ? { ...NIGHT, houses: HOUSES.map(house => inTheDark(house, 0.5)) } : { ...DAY, houses: HOUSES };

/** Always the same "random" numbers, 0 to 1, so the rug is the same rug every time. */
export function dice(seed: number): () => number {
	let state = seed;
	return () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A picture whose left edge meets its right, and its top its bottom. */
class Print {
	private readonly pixels: Float32Array;
	constructor(readonly width: number, readonly height: number, base?: string) {
		this.pixels = new Float32Array(width * height * 4);
		if (base) { const [r, g, b] = rgb(base); for (let i = 0; i < this.pixels.length; i += 4) this.pixels.set([r, g, b, 1], i); }
	}
	/** Lays a colour over one pixel. */
	private put(x: number, y: number, [r, g, b]: Rgb, alpha: number): void {
		if (alpha <= 0) return;
		const { pixels, width, height } = this, i = ((((y % height) + height) % height) * width + (((x % width) + width) % width)) * 4;
		const under = pixels[i + 3] * (1 - alpha), all = alpha + under;
		for (const [k, part] of [r, g, b].entries()) pixels[i + k] = (part * alpha + pixels[i + k] * under) / all;
		pixels[i + 3] = all;
	}
	/** A stroke with round ends, its edge soft. Of no length it is a dot. */
	stroke(x0: number, y0: number, x1: number, y1: number, width: number, colour: string, alpha = 1): this {
		const r = width / 2, dx = x1 - x0, dy = y1 - y0, long = dx * dx + dy * dy || 1, ink = rgb(colour);
		for (let y = Math.floor(Math.min(y0, y1) - r - 1); y <= Math.max(y0, y1) + r + 1; y++) for (let x = Math.floor(Math.min(x0, x1) - r - 1); x <= Math.max(x0, x1) + r + 1; x++) {
			const px = x + 0.5 - x0, py = y + 0.5 - y0, t = Math.max(0, Math.min(1, (px * dx + py * dy) / long));
			this.put(x, y, ink, alpha * Math.max(0, Math.min(1, r + 0.5 - Math.hypot(px - dx * t, py - dy * t))));
		}
		return this;
	}
	dot(x: number, y: number, radius: number, colour: string, alpha = 1): this { return this.stroke(x, y, x, y, radius * 2, colour, alpha); }
	block(x0: number, y0: number, x1: number, y1: number, colour: string): this {
		for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) this.put(x, y, rgb(colour), 1);
		return this;
	}
	picture(pixelRatio = 2): Picture {
		// A plain loop: `Uint8Array.from` with a function is thirty times as slow, and the display waits for it.
		const { pixels } = this, data = new Uint8Array(pixels.length);
		for (let i = 0; i < data.length; i++) data[i] = Math.round(i % 4 === 3 ? pixels[i] * 255 : pixels[i]);
		return { data: { width: this.width, height: this.height, data }, pixelRatio };
	}
}

/**
 * The carpet's pile, laid over the whole print: rows of short fibres, some catching the light and some in shadow. See-through, so
 * roads, ponds and houses are all woven of the same stuff.
 */
export function pile(): Picture {
	const size = 256, print = new Print(size, size), roll = dice(7), step = 8;
	for (let row = 0; row < size / step; row++) for (let i = 0; i < size / step; i++) for (const light of [false, true]) {
		const x = i * step + (row % 2) * step / 2 + roll() * 5, y = row * step + roll() * 5, lean = (roll() - 0.5) * 4, long = 4 + roll() * 5;
		print.stroke(x, y, x + lean, y + long, 1.7, light ? "#ffffff" : "#0c1c18", (0.08 + roll() * 0.21) * (light ? 0.8 : 1));
	}
	return print.picture();
}

/** Round printed trees seen from above, on their own grass. */
function trees(ground: string, { tree, leaf, trunk }: Inks, spots: readonly (readonly [x: number, y: number, radius: number])[], size = 192): Picture {
	const print = new Print(size, size, ground);
	for (const [x, y, r] of spots) {
		print.dot(x + r * 0.16, y + r * 0.2, r, trunk).dot(x, y, r, tree);
		for (const [dx, dy, much] of [[-0.32, -0.34, 0.36], [0.28, -0.12, 0.26], [-0.1, 0.36, 0.24]]) print.dot(x + dx * r, y + dy * r, r * much, leaf);
	}
	return print.picture();
}
/** Plain ground, as a picture so that every kind of ground can be one layer of the map. */
const flat = (ground: string): Picture => new Print(16, 16, ground).picture();
function pond({ water, ripple }: Inks): Picture {
	const print = new Print(256, 256, water);
	// Each ripple is two humps, like a child's drawing of the sea.
	for (const [x, y] of [[38, 44], [166, 22], [104, 112], [222, 142], [30, 176], [142, 208]]) for (const hump of [0, 1]) for (let i = 0; i < 6; i++) {
		const at = (k: number) => [x + (hump + k / 6) * 17, y - Math.sin((k / 6) * Math.PI) * 6] as const;
		print.stroke(...at(i), ...at(i + 1), 3.4, ripple);
	}
	return print.picture();
}
/**
 * The downloaded map has whole suburbs of houses as one shape, so there the colours come from a patchwork laid over them all, in
 * patches about the size of a big building. There is one for each zoom from PATCHWORK[0], so a house keeps its colour as you come closer.
 */
export const PATCHWORK = [14, 15, 16, 17, 18] as const;
function patchwork({ houses }: Inks): Print {
	const high = 48, rows = 6, across = 5, print = new Print(320, high * rows), roll = dice(5);
	let last = 0;
	for (let row = 0; row < rows; row++) {
		// Rows that start in different places, with patches of different lengths, so it never looks like a chessboard.
		const start = Math.floor(roll() * 64), cuts = Array.from({ length: across }, (_, i) => start + i * 64 + Math.floor(roll() * 28));
		for (const [i, cut] of cuts.entries()) {
			last = (last + 1 + Math.floor(roll() * (houses.length - 1))) % houses.length;
			print.block(cut, row * high, i + 1 < across ? cuts[i + 1] : cuts[0] + 320, (row + 1) * high, houses[last]);
		}
	}
	return print;
}
/** Toy track, running left to right: wooden sleepers under two pale rails. */
function track({ sleeper, rail }: Inks): Picture {
	const print = new Print(32, 32);
	print.block(4, 1, 14, 31, sleeper).block(20, 1, 30, 31, sleeper);
	return print.block(0, 7, 32, 12, rail).block(0, 20, 32, 25, rail).picture();
}
/** The front of a house as a child draws it, printed on the roofs of the small ones. */
function house({ outline, roof, door }: Inks): Picture {
	const print = new Print(48, 48);
	print.block(9, 20, 39, 44, outline);
	for (let y = 0; y < 18; y++) print.block(23 - y, 4 + y, 25 + y, 5 + y, roof);
	return print.block(20, 30, 28, 44, roof).block(12, 26, 18, 33, door).block(30, 26, 36, 33, door).picture();
}
/** A zebra crossing for a road that runs up the picture. */
function zebra({ dash }: Inks): Picture {
	const print = new Print(96, 32);
	for (let x = 4; x < 96; x += 16) print.block(x, 2, x + 8, 30, dash);
	return print.picture();
}

/** Every picture, by day and (with "-night") in the dark. The little ones that are stamped on are made darker by their layers instead. */
export function rugPictures(): Record<string, Picture> {
	const each = (dark: boolean): Record<string, Picture> => {
		const ink = inks(dark), end = dark ? "-night" : "", houses = patchwork(ink);
		return Object.fromEntries(Object.entries({
			park: trees(ink.park, ink, [[38, 52, 17], [150, 24, 13], [246, 92, 19], [118, 138, 20], [30, 214, 13], [186, 206, 17], [274, 276, 15], [96, 288, 18]], 320),
			wood: trees(ink.wood, ink, [[24, 26, 21], [76, 48, 18], [130, 20, 22], [172, 66, 18], [30, 92, 19], [104, 102, 22], [158, 126, 19], [56, 146, 21], [120, 164, 17], [10, 158, 15], [176, 172, 18]]),
			field: flat(ink.field), sand: flat(ink.sand), campus: flat(ink.campus), yard: flat(ink.yard),
			water: pond(ink), ...Object.fromEntries(PATCHWORK.map(zoom => [`houses-${zoom}`, houses.picture(2 ** (16 - zoom))])), track: track(ink),
		}).map(([name, picture]) => [name + end, picture]));
	};
	return { pile: pile(), zebra: zebra(inks(false)), house: house(inks(false)), ...each(false), ...each(true) };
}
