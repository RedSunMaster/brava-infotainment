/**
 * The comic book's printed dots, as small pictures that repeat. Real comics were shaded this way: one ink, in dots that are
 * bigger where it should be darker. Made pixel by pixel, so they are the same everywhere and join up at their edges.
 */
import type { Picture } from "./layeredLook";

export type Rgb = readonly [number, number, number];
export const rgb = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
type Point = readonly [x: number, y: number];

/** The pictures are drawn at twice the size they show at. */
const RATIO = 2;
const TAU = 2 * Math.PI;

export interface Halftone {
	/** Width of the picture and distance between rows of dots, in pixels of the picture. The dots only meet at the edges if one goes into the other. */
	size: number; step: number;
	ground: string; dot: string;
	/** How big the dot is at this place of the picture (0 to 1 across it), in pixels. */
	radius: (x: number, y: number) => number;
	/** White (or other) pen strokes over the dots. */
	strokes?: { colour: string; width: number; lines: readonly (readonly Point[])[] };
}

const blank = (size: number, ground?: Rgb) => { const data = new Uint8ClampedArray(size * size * 4); if (ground) for (let i = 0; i < data.length; i += 4) { data.set(ground, i); data[i + 3] = 255; } return data; };
/** Prints a blot of ink over what is there: `reach` pixels round a place, as solid as `cover` says for each pixel. */
function print(data: Uint8ClampedArray, size: number, [x, y]: Point, reach: number, ink: Rgb, cover: (px: number, py: number) => number): void {
	for (let py = Math.floor(y - reach); py <= y + reach; py++) for (let px = Math.floor(x - reach); px <= x + reach; px++) {
		const much = Math.max(0, Math.min(1, cover(px + 0.5, py + 0.5)));
		if (!much) continue;
		const i = (((py % size) + size) % size * size + ((px % size) + size) % size) * 4;
		for (let c = 0; c < 3; c++) data[i + c] += (ink[c] - data[i + c]) * much;
	}
}
const picture = (size: number, data: Uint8ClampedArray): Picture => ({ data: { width: size, height: size, data }, pixelRatio: RATIO });

/** Rows of dots, every other one set half a step along. Whatever goes over one edge comes in at the other. */
export function halftone({ size, step, ground, dot, radius, strokes }: Halftone): Picture {
	const data = blank(size, rgb(ground)), ink = rgb(dot);
	for (let y = 0, row = 0; y < size; y += step / 2, row++) for (let x = row % 2 ? step / 2 : 0; x < size; x += step) {
		const r = radius(x / size, y / size);
		print(data, size, [x, y], r + 1, ink, (px, py) => r + 0.5 - Math.hypot(px - x, py - y));
	}
	if (strokes) for (const line of strokes.lines) {
		const xs = line.map(([x]) => x), ys = line.map(([, y]) => y), middle: Point = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
		print(data, size, middle, (Math.max(...xs) - Math.min(...xs)) / 2 + strokes.width, rgb(strokes.colour), (px, py) => strokes.width / 2 + 0.5 - Math.min(...line.slice(1).map((to, i) => toSegment([px, py], line[i], to))));
	}
	return picture(size, data);
}
function toSegment([px, py]: Point, [ax, ay]: Point, b: Point): number {
	const bx = b[0] - ax, by = b[1] - ay, t = Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / (bx * bx + by * by || 1)));
	return Math.hypot(px - ax - bx * t, py - ay - by * t);
}

/** A little wave, as a pen draws it: `long` pixels, sagging in the middle. */
const ripple = (x: number, y: number, long: number, sag: number): Point[] => Array.from({ length: 9 }, (_, i) => [x + (long * i) / 8, y + Math.sin((Math.PI * i) / 8) * sag] as const);

/** Windows with the light on, for the roofs at night: small, in twos and ones, and nothing drawn between them. */
function windows(light: string, lit: readonly string[]): Picture {
	const cell = 14, size = cell * lit.length, data = blank(size), on = rgb(light);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (x % cell >= 4 && x % cell < 10 && y % cell >= 3 && y % cell < 11 && lit[Math.floor(y / cell)][Math.floor(x / cell)] === "#") data.set([...on, 255], (y * size + x) * 4);
	return picture(size, data);
}
/** Bigger and smaller dots in slow bands, slanting across the picture and coming round again at its edges. */
const bands = (least: number, most: number, across: number, down: number) => (x: number, y: number) => least + (most - least) * (0.5 + 0.5 * Math.sin(TAU * (across * x + down * y)));

/** The sea's swell: dots that swell and shrink in long uneven waves. */
const swell = (x: number, y: number) => 3.3 + 1.5 * Math.sin(TAU * (2 * y + 0.12 * Math.sin(TAU * x) + 0.1)) + 0.9 * Math.sin(TAU * (x + y));

/** Every picture there is, each once for the day ("-day") and once for the night. */
export function comicPictures(): Record<string, Picture> {
	const sea = { size: 256, step: 16, radius: swell }, waves = [ripple(24, 40, 38, 7), ripple(68, 50, 18, 4), ripple(150, 116, 44, 8), ripple(132, 128, 14, 3), ripple(62, 200, 34, 6), ripple(212, 232, 26, 5)];
	const ground = { size: 96, step: 16 };
	return {
		"land-day": halftone({ ...ground, ground: "#fff3cf", dot: "#ffdf94", radius: bands(1.6, 3.4, 1, 1) }),
		"land-night": halftone({ ...ground, ground: "#2a2154", dot: "#211946", radius: bands(1.8, 3.8, 1, 1) }),
		"town-day": halftone({ ...ground, ground: "#ffe7c9", dot: "#ffc58f", radius: bands(2, 3.6, 1, -1) }),
		"town-night": halftone({ ...ground, ground: "#32265f", dot: "#271c4e", radius: bands(2, 4, 1, -1) }),
		"park-day": halftone({ ...ground, ground: "#93dd62", dot: "#55b83f", radius: bands(2, 5, 1, 1) }),
		"park-night": halftone({ ...ground, ground: "#1d4a55", dot: "#143844", radius: bands(2, 5, 1, 1) }),
		"wood-day": halftone({ ...ground, ground: "#6cc850", dot: "#2f9440", radius: bands(3.4, 6, 1, 1) }),
		"wood-night": halftone({ ...ground, ground: "#173f4b", dot: "#0e2c3a", radius: bands(3.4, 6, 1, 1) }),
		"sand-day": halftone({ ...ground, ground: "#ffe27a", dot: "#ffb938", radius: bands(1.6, 3, 1, 1) }),
		"sand-night": halftone({ ...ground, ground: "#51406b", dot: "#3f3058", radius: bands(1.6, 3, 1, 1) }),
		"water-day": halftone({ ...sea, ground: "#35b3f5", dot: "#1590e2", strokes: { colour: "#ffffff", width: 3.6, lines: waves } }),
		"water-night": halftone({ ...sea, ground: "#17357c", dot: "#0f2360", strokes: { colour: "#5d83d6", width: 3, lines: waves } }),
		// Both times of day have it: by day it is not shown.
		"lights": windows("#f2c14a", ["#..#", "....", ".#..", "...."]),
	};
}
