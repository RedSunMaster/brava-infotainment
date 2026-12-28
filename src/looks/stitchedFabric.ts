import type { Picture } from "./layeredLook";

/**
 * The cloth, thread and tape of the Stitched style, drawn pixel by pixel. Every picture repeats without a join: each weave's threads
 * go evenly into the picture's size, and the noise wraps round at its edges.
 */
export type Colour = readonly [r: number, g: number, b: number];
/** How much lighter or darker (about -0.1 to 0.1) a cloth is at a pixel. `size` is where it starts over. */
export type Weave = (x: number, y: number, size: number) => number;

export const hex = (colour: string): Colour => [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16)) as unknown as Colour;
const wrap = (value: number, size: number) => ((value % size) + size) % size;
const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
/** Always the same number from 0 to 1 for the same spot. */
export function spot(x: number, y: number, seed = 0): number {
	let n = Math.imul(x + 101, 374761393) ^ Math.imul(y + 57, 668265263) ^ Math.imul(seed + 13, 1274126177);
	n = Math.imul(n ^ (n >>> 13), 1274126177);
	return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
/** Soft blotches `step` pixels apart. */
function blotch(x: number, y: number, size: number, step: number, seed: number): number {
	const cells = size / step, cx = Math.floor(x / step), cy = Math.floor(y / step), fx = x / step - cx, fy = y / step - cy;
	const at = (i: number, j: number) => spot(wrap(cx + i, cells), wrap(cy + j, cells), seed);
	const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
	return (at(0, 0) * (1 - sx) + at(1, 0) * sx) * (1 - sy) + (at(0, 1) * (1 - sx) + at(1, 1) * sx) * sy - 0.5;
}

/** Pressed wool: cloudy, with short fibres. */
export const felt: Weave = (x, y, size) => blotch(x, y, size, 16, 1) * 0.09 + blotch(x, y, size, 4, 2) * 0.12 + blotch(x, y, size, 2, 3) * 0.08;
/** Diagonal ribs with pale flecks. */
export const denim: Weave = (x, y, size) => {
	const rib = wrap(x + y, 8);
	return (rib < 3 ? -0.09 : rib < 4 || rib > 6 ? 0 : 0.07) + (spot(wrap(x, size) >> 1, wrap(y, size), 4) - 0.5) * 0.1 + blotch(x, y, size, 32, 5) * 0.08;
};
/** Threads over and under each other, four pixels apart, no two quite the same. */
export const linen: Weave = (x, y, size) => {
	const across = Math.floor(wrap(x, size) / 4), down = Math.floor(wrap(y, size) / 4), over = (across + down) % 2 === 0;
	const edge = over ? wrap(y, 4) : wrap(x, 4);
	return (edge === 0 ? -0.09 : edge === 2 ? 0.05 : 0.01) + (over ? 0.02 : -0.02) + ((over ? spot(0, down, 6) : spot(across, 0, 7)) - 0.5) * 0.08;
};
/** Ribs, like a ploughed field from the air. */
export const corduroy: Weave = (x, y, size) => {
	const rib = Math.sin((wrap(x, 16) / 16) * Math.PI);
	return rib * 0.24 - 0.16 + (spot(wrap(x, size) >> 1, wrap(y, size) >> 1, 8) - 0.5) * 0.07;
};
/** A picnic cloth's checks. */
export const gingham: Weave = (x, y, size) => ((wrap(x, 32) < 16 ? 0.045 : -0.035) + (wrap(y, 32) < 16 ? 0.045 : -0.035)) + linen(x, y, size) * 0.6;
/** Long soft folds with a shine along their tops. `size` wide, and quietly woven on the slant. */
export const satin: Weave = (x, y, size) => {
	const turn = (2 * Math.PI) / size, u = x * turn, v = y * turn;
	const fold = Math.sin(u + 2 * v + 0.9 * Math.sin(v + 0.7) + 0.5 * Math.sin(2 * u - v)), shine = Math.max(0, fold) ** 3;
	return fold * 0.045 + shine * 0.055 + (wrap(x - y, 4) < 2 ? 0.012 : -0.012);
};

export const shade = (colour: Colour, by: number): Colour => [Math.min(255, colour[0] * (1 + by)), Math.min(255, colour[1] * (1 + by)), Math.min(255, colour[2] * (1 + by))];
export const mix = (a: Colour, b: Colour, t: number): Colour => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export function draw(width: number, height: number, pixel: (x: number, y: number) => readonly [Colour, number?]): Picture {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++) {
		const [colour, alpha = 1] = pixel(x, y);
		data[at++] = colour[0]; data[at++] = colour[1]; data[at++] = colour[2]; data[at++] = alpha * 255;
	}
	return { data: { width, height, data }, pixelRatio: 1 };
}

/** Weaves worked out once: day and night, and many patches of a quilt, are the same cloth in other colours. */
const woven = new Map<Weave, Map<number, Float32Array>>();
export function wovenPiece(weave: Weave, size: number): Float32Array {
	let sizes = woven.get(weave), piece = sizes?.get(size);
	if (!sizes) woven.set(weave, sizes = new Map());
	if (!piece) sizes.set(size, piece = Float32Array.from({ length: size * size }, (_, i) => weave(i % size, Math.floor(i / size), size)));
	return piece;
}
/** One cloth. `print` puts something on it: a colour and how strongly, or nothing. A `pixelRatio` of a half draws it twice as large. */
export const cloth = (colour: string, weave: Weave, size = 128, print?: (x: number, y: number) => readonly [Colour, number] | null, pixelRatio = 1): Picture => {
	const base = hex(colour), piece = wovenPiece(weave, size);
	return { ...draw(size, size, (x, y) => {
		const by = piece[y * size + x], on = print?.(x, y);
		return [shade(on ? mix(base, on[0], on[1]) : base, by)];
	}), pixelRatio };
};
/** How far a point is from the line between two others. */
function fromLine(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
	const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1));
	return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}
/** Trees embroidered on the woods, seen from above so that they are right whichever way the map is turned: eight stitches out from the middle. */
export const trees = (colour: string) => {
	const thread = hex(colour);
	return (x: number, y: number): readonly [Colour, number] | null => {
		const px = wrap(x - (wrap(y, 128) >= 64 ? 32 : 0), 64) - 32, py = wrap(y, 64) - 32, far = Math.hypot(px, py);
		if (far > 14) return null;
		const eighth = Math.PI / 4, spoke = Math.round(Math.atan2(py, px) / eighth), reach = spoke % 2 ? 9 : 12, a = spoke * eighth;
		const off = fromLine(px, py, Math.cos(a) * 3.5, Math.sin(a) * 3.5, Math.cos(a) * reach, Math.sin(a) * reach);
		return off < 1.8 ? [thread, clamp(1.8 - off) * 0.62] : null;
	};
};
export const dots = (colour: string) => {
	const ink = hex(colour);
	return (x: number, y: number): readonly [Colour, number] | null => {
		const px = wrap(x, 32) - 16, py = wrap(y, 32) - 16, corner = Math.hypot(16 - Math.abs(px), 16 - Math.abs(py)), off = Math.min(Math.hypot(px, py), corner);
		return off < 3.4 ? [ink, clamp(3.4 - off) * 0.6] : null;
	};
};

/** The ground: squares and oblongs of cloth sewn together, this many cells across. */
export const CELLS = 8;
export interface Patch { x: number; y: number; wide: number; high: number; cloth: number }
/** Fits patches of 1 to 3 cells together until every cell is covered, going round the edges. No patch lies beside one of the same cloth if that can be helped. */
export function quiltPlan(cloths: number): { patches: Patch[]; of: number[] } {
	const of = new Array<number>(CELLS * CELLS).fill(-1), patches: Patch[] = [];
	const cell = (x: number, y: number) => wrap(y, CELLS) * CELLS + wrap(x, CELLS);
	for (let y = 0; y < CELLS; y++) for (let x = 0; x < CELLS; x++) {
		if (of[cell(x, y)] >= 0) continue;
		const n = patches.length, free = (wide: number, high: number) => { for (let j = 0; j < high; j++) for (let i = 0; i < wide; i++) if (of[cell(x + i, y + j)] >= 0) return false; return true; };
		let wide = 1 + Math.floor(spot(n, 1, 21) * 2.6), high = 1 + Math.floor(spot(n, 2, 21) * 2.6);
		while (!free(wide, high)) { if (wide >= high && wide > 1) wide--; else high--; }
		const beside = new Set<number>();
		for (let j = -1; j <= high; j++) for (let i = -1; i <= wide; i++) { const other = of[cell(x + i, y + j)]; if (other >= 0) beside.add(patches[other].cloth); }
		const first = Math.floor(spot(n, 3, 21) * cloths), order = Array.from({ length: cloths }, (_, i) => (first + i) % cloths);
		patches.push({ x, y, wide, high, cloth: order.find(i => !beside.has(i)) ?? first });
		for (let j = 0; j < high; j++) for (let i = 0; i < wide; i++) of[cell(x + i, y + j)] = n;
	}
	return { patches, of };
}
/** The size the quilt's weaves repeat at. It goes evenly into every quilt. */
const PIECE = 128;
const QUILT_WEAVES: readonly Weave[] = [felt, linen, denim, felt, gingham, linen, felt];
/** `cell` is how many pixels a cell is. */
export function quilt(cloths: readonly string[], stitch: string, cell: number): Picture {
	const { patches, of } = quiltPlan(cloths.length), colours = cloths.map(hex), thread = hex(stitch), size = cell * CELLS, pieces = cloths.map((_, i) => wovenPiece(QUILT_WEAVES[i % QUILT_WEAVES.length], PIECE));
	return draw(size, size, (x, y) => {
		const patch = patches[of[Math.floor(y / cell) * CELLS + Math.floor(x / cell)]];
		const px = wrap(x - patch.x * cell, size), py = wrap(y - patch.y * cell, size), wide = patch.wide * cell, high = patch.high * cell;
		const side = Math.min(px, wide - 1 - px), end = Math.min(py, high - 1 - py), edge = Math.min(side, end), along = side < end ? py : px;
		const colour = shade(colours[patch.cloth], pieces[patch.cloth][(y % PIECE) * PIECE + (x % PIECE)]);
		if (edge < 3) return [shade(colour, edge < 1 ? -0.2 : -0.07)];
		if (edge >= 6 && edge < 8 && wrap(along, 12) >= 3 && wrap(along, 12) < 10) return [mix(colour, thread, 0.6)];
		return [edge < 6 ? shade(colour, 0.05) : colour];
	});
}

/** A sewn patch's edge, laid just inside it: dark where it is folded under, then a row of stitches. The top of the picture is the outside. */
export function hem(fold: string, stitch: string): Picture {
	const dark = hex(fold), thread = hex(stitch);
	return draw(32, 24, (x, y) => {
		const off = fromLine(x + 0.5, y + 0.5, 8, 14, 24, 14);
		if (off < 3) return [shade(thread, (13 - y) * 0.04), clamp(3 - off)];
		return y < 5 ? [dark, 0.55 * (1 - y / 6)] : [dark, clamp(5 - off, 0, 2) * 0.16];
	});
}
/** A road's tape, its two edges sewn down with one row of stitches or two, and its shadow outside them. The middle is covered by `tape`. */
export const SEAM_HIGH = 80, SEAM_SHADE = 9;
export function seam(colour: string, stitch: string, rows: 1 | 2, shadow: string): Picture {
	const base = hex(colour), thread = hex(stitch), dark = hex(shadow);
	return draw(96, SEAM_HIGH, (x, y) => {
		const in_ = Math.min(y, SEAM_HIGH - 1 - y) + 0.5 - SEAM_SHADE, cotton = shade(base, linen(x, y, 32) * 0.35 + (in_ < 2 ? -0.16 : 0));
		if (in_ < 0) return [dark, 0.8 * (1 + in_ / (SEAM_SHADE + 1))];
		const row = (at: number, start: number) => { const px = wrap(x + 0.5 - start, 32); return Math.min(fromLine(px, in_, 6, at, 23, at), fromLine(px - 32, in_, 6, at, 23, at)); };
		const off = rows === 2 ? Math.min(row(4.6, 0), row(10, 0)) : row(6.6, 0), thick = rows === 2 ? 1.7 : 2.2;
		return [mix(off < thick + 1.5 ? shade(cotton, -0.1) : cotton, thread, clamp(thick + 0.5 - off))];
	});
}
/** The plain cotton down the middle of a road. */
export const tape = (colour: string): Picture => { const base = hex(colour); return draw(64, 32, (x, y) => [shade(base, linen(x, y, 64) * 0.35)]); };
/** A railway: a closed zip. */
export function zip(colour: string, metal: string): Picture {
	const base = hex(colour), teeth = hex(metal);
	return draw(16, 32, (x, y) => {
		const upper = y < 16, px = wrap(x + (upper ? 0 : 8), 16), depth = upper ? y : 31 - y;
		const tooth = depth > 7 && px >= 2 && px < 10 || Math.abs(y - 15.5) < 3 && px >= 3 && px < 9;
		return [tooth ? shade(teeth, px < 4 ? 0.15 : px > 7 ? -0.2 : 0) : shade(base, depth < 2 ? -0.25 : linen(x, y, 16) * 0.6)];
	});
}

/** Thick thread, sewn: one stitch `length` pixels long and the gap after it, the thread twisted from two strands, with its shadow on the cloth and a hole at either end. */
export const THREAD_HIGH = 40, THREAD_GAP = 18;
export function thread(colour: string, length: number): Picture {
	const base = hex(colour), black: Colour = [20, 8, 30], middle = THREAD_HIGH / 2 - 1, half = 11.5, wide = length + THREAD_GAP, from = THREAD_GAP / 2 + half, to = wide - from;
	return draw(wide, THREAD_HIGH, (x, y) => {
		const px = x + 0.5, py = y + 0.5, off = fromLine(px, py, from, middle, to, middle) - half;
		const under = fromLine(px, py, from, middle + 3, to, middle + 3) - half, hole = Math.min(Math.hypot(px - from + half, py - middle), Math.hypot(px - to - half, py - middle));
		const shadow = Math.max(clamp(1 - under / 5.5) * 0.42, clamp(5 - hole) * 0.6);
		if (off > 0.5) return [black, shadow];
		const round = (py - middle) / half, twist = Math.sin(((px - from) * 0.8 + (py - middle) * 0.75 + 2.4 * round * Math.abs(round)) * ((2 * Math.PI) / 11));
		const lit = 0.3 * Math.sqrt(Math.max(0, 1 - (round + 0.3) ** 2)) - 0.14 + (twist < -0.55 ? -0.2 : twist > 0.75 ? 0.1 : 0);
		const rim = clamp((off + 2.6) / 2.4) * 0.45;
		const cover = clamp(0.5 - off), bright = mix(shade(base, lit), [255, 255, 255], Math.abs(round + 0.38) < 0.13 && twist > -0.3 ? 0.42 : 0);
		return [mix(black, mix(bright, black, rim), cover), Math.max(shadow, cover)];
	});
}
