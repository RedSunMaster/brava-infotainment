/**
 * The pictures the lava style is made of, worked out pixel by pixel so they repeat with no seam: crust with hot cracks, molten rock,
 * the road's stone slabs, and the tops of basalt columns. Everything random comes from a fixed list of numbers, so they are the same each time.
 */
import type { Picture } from "./layeredLook";

type Colour = readonly [r: number, g: number, b: number];
/** Colours to go through, from 0 to 1. */
type Ramp = readonly (readonly [at: number, colour: Colour])[];

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const smooth = (from: number, to: number, value: number) => { const t = clamp((value - from) / (to - from)); return t * t * (3 - 2 * t); };
/** Whole numbers only (`| 0`): the remainder of any other kind is many times as slow, and there are millions. */
const wrap = (value: number, size: number) => { const rest = (value | 0) % (size | 0); return rest < 0 ? rest + size : rest; };

/** A random number from 0 to 1 that is always the same for the same place. */
export function chance(x: number, y: number, seed: number): number {
	let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
	h = Math.imul(h ^ (h >>> 13), 1103515245);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** The random numbers of a whole grid, worked out once: a picture asks for each of them thousands of times, and the display waits for it. */
const chances = (across: number, down: number, seed: number) => Float64Array.from({ length: across * down }, (_, i) => chance(i % across, Math.floor(i / across), seed));

type Hills = (x: number, y: number) => number;
/** Smooth hills and dips from 0 to 1, repeating every `across` by `down` of them. */
function hills(across: number, down: number, seed: number): Hills {
	const table = chances(across, down, seed);
	return (x, y) => {
		const x0 = Math.floor(x), y0 = Math.floor(y), u = smooth(0, 1, x - x0), v = smooth(0, 1, y - y0);
		const left = wrap(x0, across), right = wrap(x0 + 1, across), top = wrap(y0, down) * across, under = wrap(y0 + 1, down) * across;
		return (table[top + left] * (1 - u) + table[top + right] * u) * (1 - v) + (table[under + left] * (1 - u) + table[under + right] * u) * v;
	};
}
/** The same with smaller hills on top of them. `x` and `y` go from 0 to 1 over the picture. */
function rough(across: number, down: number, seed: number): Hills {
	const big = hills(across, down, seed), middle = hills(across * 2, down * 2, seed + 1), small = hills(across * 4, down * 4, seed + 2);
	return (x, y) => big(x * across, y * down) * 0.55 + middle(x * across * 2, y * down * 2) * 0.3 + small(x * across * 4, y * down * 4) * 0.15;
}

/** `rough` for every pixel of a picture. Row by row, which is many times as fast as asking for each. */
function roughOver(width: number, height: number, across: number, down: number, seed: number): Float32Array {
	const over = new Float32Array(width * height);
	for (const [fine, weight] of [[1, 0.55], [2, 0.3], [4, 0.15]]) {
		const wide = across * fine, high = down * fine, table = chances(wide, high, seed + Math.log2(fine)), row = new Float64Array(wide + 1);
		const left = Int32Array.from({ length: width }, (_, px) => Math.floor(px / width * wide)), share = Float64Array.from(left, (at, px) => smooth(0, 1, px / width * wide - at));
		for (let py = 0; py < height; py++) {
			const y = py / height * high, top = Math.floor(y), v = smooth(0, 1, y - top), upper = top * wide, lower = wrap(top + 1, high) * wide;
			for (let i = 0; i < wide; i++) row[i] = table[upper + i] * (1 - v) + table[lower + i] * v;
			row[wide] = row[0];
			for (let px = 0, i = py * width; px < width; px++, i++) over[i] += (row[left[px]] * (1 - share[px]) + row[left[px] + 1] * share[px]) * weight;
		}
	}
	return over;
}

/** Which plate of broken rock a point is on (its shade, 0 to 1), and how far it is from the crack round it (in plates, so about 0 to 0.5). */
function plates(across: number, down: number, seed: number): (x: number, y: number) => readonly [plate: number, crack: number] {
	// The middle of every plate, and of four more past each edge, so that nothing has to be wrapped for each pixel.
	const past = 4, wide = across + past * 2, size = wide * (down + past * 2);
	const rights = new Float64Array(size), downs = new Float64Array(size), shades = new Float64Array(size);
	for (let at = 0; at < size; at++) {
		const i = at % wide - past, j = Math.floor(at / wide) - past, a = wrap(i, across), b = wrap(j, down);
		rights[at] = i + 0.12 + chance(a, b, seed) * 0.76; downs[at] = j + 0.12 + chance(a, b, seed + 9) * 0.76; shades[at] = chance(a, b, seed + 5);
	}
	const found: [number, number] = [0, 0];
	return (x, y) => {
		const px = x * across, py = y * down, here = (Math.floor(py) + past) * wide + Math.floor(px) + past;
		let best = Infinity, mine = 0, mx = 0, my = 0;
		for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
			const at = here + j * wide + i, dx = rights[at] - px, dy = downs[at] - py, d = dx * dx + dy * dy;
			if (d < best) { best = d; mine = at; mx = dx; my = dy; }
		}
		let crack = Infinity;
		for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
			if (!i && !j) continue;
			const at = mine + j * wide + i, dx = rights[at] - px, dy = downs[at] - py, ex = dx - mx, ey = dy - my;
			const far = ((mx + dx) * ex + (my + dy) * ey) / 2 / Math.sqrt(ex * ex + ey * ey);
			if (far < crack) crack = far;
		}
		found[0] = shades[mine]; found[1] = crack;
		return found;
	};
}

function ramp(stops: Ramp, at: number): Colour {
	let i = 1;
	while (i < stops.length - 1 && stops[i][0] < at) i++;
	const [a, from] = stops[i - 1], [b, to] = stops[i], t = clamp((at - a) / (b - a));
	return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
}

export interface Pixels { width: number; height: number; data: Uint8ClampedArray }
function paint(width: number, height: number, colourAt: (x: number, y: number, px: number, py: number) => Colour): Pixels {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let py = 0, i = 0; py < height; py++) for (let px = 0; px < width; px++, i += 4) {
		const [r, g, b] = colourAt(px / width, py / height, px, py);
		data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
	}
	return { width, height, data };
}
/** The same picture for the night: dimmer, and the little light there is a bit redder. */
function dimmed({ width, height, data }: Pixels, by: number): Pixels {
	const less = new Uint8ClampedArray(data);
	for (let i = 0; i < less.length; i += 4) { less[i] *= by; less[i + 1] *= by * 0.9; less[i + 2] *= by * 0.9; }
	return { width, height, data: less };
}

/** Light from the top left on a bumpy surface: how much brighter or darker than flat each pixel is. */
function relief(width: number, height: number, bump: Float32Array, strength: number): Float32Array {
	const at = (x: number, y: number) => bump[wrap(y, height) * width + wrap(x, width)];
	return bump.map((_, i) => { const x = i % width, y = (i - x) / width; return clamp((at(x + 1, y + 1) - at(x - 1, y - 1)) * strength, -0.5, 0.5); });
}

const HOT: Ramp = [[0, [0, 0, 0]], [0.25, [84, 14, 4]], [0.6, [190, 52, 7]], [0.85, [218, 88, 13]], [1, [240, 136, 38]]];

/** Slowly cooled lava: dark plates of crust, and between them cracks that still glow in some places and have gone out in others. Less `fire` is colder. */
export function crust(size = 512, across = 9, fire = 1, shade = 1): Pixels {
	const crack = new Float32Array(size * size), plate = new Float32Array(size * size), bump = new Float32Array(size * size);
	const plateAt = plates(across, across, 3), right = roughOver(size, size, 14, 14, 21), down = roughOver(size, size, 14, 14, 41), grain = roughOver(size, size, 20, 20, 61), heats = roughOver(size, size, 4, 4, 81);
	for (let i = 0; i < crack.length; i++) {
		const px = i % size, x = px / size, y = (i - px) / size / size;
		// Bent a little, so the cracks wander as they do in rock.
		const found = plateAt(x + (right[i] - 0.5) * 0.07, y + (down[i] - 0.5) * 0.07);
		plate[i] = found[0]; crack[i] = found[1];
		bump[i] = smooth(0, 0.2, found[1]) + grain[i] * 0.9;
	}
	const light = relief(size, size, bump, 1.1);
	return paint(size, size, (_x, _y, px, py) => {
		const i = py * size + px, heat = smooth(0.34, 0.66, heats[i]), wide = 0.012 + heat * 0.05;
		const stone = (30 + plate[i] * 13) * (1 + light[i]) * shade;
		// The rock beside a hot crack is lit by it.
		const glow = Math.exp(-crack[i] / 0.085) * heat * 0.4, core = clamp(1 - crack[i] / wide) ** 0.7 * (0.2 + 0.8 * heat);
		const [r, g, b] = ramp(HOT, Math.max(core, glow) * fire), cover = clamp(core * 2.5);
		return [stone * 1.1 * (1 - cover) + r, stone * 0.93 * (1 - cover) + g, stone * 0.9 * (1 - cover) + b];
	});
}

const MOLTEN: Ramp = [[0, [150, 32, 6]], [0.28, [208, 62, 6]], [0.55, [240, 104, 12]], [0.8, [252, 150, 30]], [1, [255, 212, 106]]];
/** The open sea fills the screen on a map of the country, so there it is deeper and calmer. */
const DEEP: Ramp = [[0, [92, 17, 5]], [0.4, [142, 34, 5]], [0.7, [176, 54, 7]], [1, [216, 100, 22]]];
/** Molten rock, in slow bright swirls: `across` of them before it repeats. */
export function molten(size = 256, across = 4, colours: Ramp = MOLTEN, body = 0.62): Pixels {
	const bend = 2.2 / across, wide = Math.max(3, across - 1), threads = across + 1;
	const right = roughOver(size, size, wide, wide, 11), down = roughOver(size, size, wide, wide, 31), swirls = rough(across, across, 51), lines = hills(threads, threads, 71);
	return paint(size, size, (x, y, px, py) => {
		const i = py * size + px, bx = (right[i] - 0.5) * bend, by = (down[i] - 0.5) * bend;
		const swirl = swirls(x + bx, y + by);
		// Bright where the slope turns over, which makes long thin threads.
		const thread = 1 - Math.abs(lines((x + by) * threads, (y + bx) * threads) * 2 - 1);
		return ramp(colours, clamp(smooth(0.2, 0.8, swirl) * body + thread ** 5 * 0.5));
	});
}
export const deepSea = (): Pixels => molten(512, 9, DEEP, 0.46);

/** The road, side to side: broken slabs of pale, cold stone. Only its length repeats, and its sides are plain, so roads can cross. */
export function slabs(width = 192, height = 48): Pixels {
	const across = 6, down = 2, crack = new Float32Array(width * height), plate = new Float32Array(width * height), bump = new Float32Array(width * height);
	const plateAt = plates(across, down, 7), along = roughOver(width, height, 12, 4, 23), aside = roughOver(width, height, 12, 4, 43), grain = roughOver(width, height, 24, 6, 63);
	for (let i = 0; i < crack.length; i++) {
		const px = i % width, x = px / width, y = (i - px) / width / height;
		const found = plateAt(x + (along[i] - 0.5) * 0.03, y + (aside[i] - 0.5) * 0.12);
		plate[i] = found[0]; crack[i] = found[1]; bump[i] = smooth(0, 0.16, found[1]) + grain[i] * 0.5;
	}
	const light = relief(width, height, bump, 0.35);
	return paint(width, height, (_x, _y, px, py) => {
		const i = py * width + px, stone = (108 + plate[i] * 30) * (1 + light[i]) * (0.42 + 0.58 * smooth(0.015, 0.075, crack[i]));
		return [stone, stone * 0.95, stone * 0.9];
	});
}

/** The tops of basalt columns: six-sided, close together, some higher than others. */
export function columns(size = 128, across = 7, down = 8): Pixels {
	return paint(size, size, (x, y) => {
		const py = y * down, row = Math.floor(py);
		let first = Infinity, second = Infinity, which = 0;
		for (let j = row - 1; j <= row + 1; j++) {
			const shift = wrap(j, 2) / 2, near = Math.round(x * across - shift - 0.5);
			for (let i = near - 1; i <= near + 1; i++) {
				const d = Math.hypot(i + shift + 0.5 - x * across, (j + 0.5 - py) * 0.866);
				if (d < first) { second = first; first = d; which = chance(wrap(i, across), wrap(j, down), 13); } else if (d < second) second = d;
			}
		}
		const stone = (42 + which * 22) * (0.55 + 0.45 * smooth(0.02, 0.16, second - first));
		return [stone, stone * 0.96, stone];
	});
}

export function lavaPictures(): Record<string, Picture> {
	const both = (name: string, picture: Pixels, night: number, pixelRatio: number): Record<string, Picture> => ({ [name]: { data: picture, pixelRatio }, [`${name}-dark`]: { data: dimmed(picture, night), pixelRatio } });
	return { ...both("crust", crust(), 0.7, 1.4), ...both("cold", crust(256, 5, 0.34, 0.46), 0.75, 1.4), ...both("molten", molten(), 0.62, 1), ...both("sea", deepSea(), 0.55, 1), ...both("slabs", slabs(), 0.84, 1), ...both("columns", columns(), 0.72, 1.4) };
}
