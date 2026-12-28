/**
 * The ink style's materials, painted pixel by pixel: washi paper, washes of thin ink, and brush strokes from soaked to nearly dry. Each
 * repeats without a seam: the washes both ways, the strokes along their length.
 */
import type { Picture } from "./layeredLook";

export type Shade = readonly [red: number, green: number, blue: number];
export const shade = (hex: string): Shade => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as unknown as Shade;

/** A random number from 0 to 1 for a point on a grid, always the same for the same point. */
function chance(x: number, y: number, seed: number): number {
	let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed + 1, 1274126177);
	h = Math.imul(h ^ (h >>> 13), 1103515245);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const ease = (t: number) => t * t * (3 - 2 * t);
/** 0 up to `from`, 1 from `to` on, and smooth between. */
export const rise = (from: number, to: number, value: number): number => ease(Math.max(0, Math.min(1, (value - from) / (to - from))));

/** Smooth noise from 0 to 1 over u, v in 0 to 1, with this many bumps each way. It repeats after 1. */
export function noise(u: number, v: number, across: number, down: number, seed: number): number {
	const x = u * across, y = v * down, x0 = Math.floor(x), y0 = Math.floor(y), tx = ease(x - x0), ty = ease(y - y0);
	const at = (dx: number, dy: number) => chance((((x0 + dx) % across) + across) % across, (((y0 + dy) % down) + down) % down, seed);
	return (at(0, 0) * (1 - tx) + at(1, 0) * tx) * (1 - ty) + (at(0, 1) * (1 - tx) + at(1, 1) * tx) * ty;
}
const cloudy = (u: number, v: number, bumps: number, seed: number) => noise(u, v, bumps, bumps, seed) * 0.6 + noise(u, v, bumps * 2, bumps * 2, seed + 1) * 0.28 + noise(u, v, bumps * 4, bumps * 4, seed + 2) * 0.12;

/** What is worked out for a picture once and then coloured, as the same strokes serve day and night, old ink and new. */
interface Mask { width: number; height: number; /** How much ink there is, 0 to 1. */ ink: Float32Array; /** How far it is towards its second colour. */ tone: Float32Array }
function mask(width: number, height: number, at: (u: number, v: number, i: number) => readonly [ink: number, tone: number]): Mask {
	const made: Mask = { width, height, ink: new Float32Array(width * height), tone: new Float32Array(width * height) };
	for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) [made.ink[i], made.tone[i]] = at(x / width, y / height, i);
	return made;
}
const kept = new Map<string, Mask>();
const once = (name: string, make: () => Mask): Mask => { let made = kept.get(name); if (!made) kept.set(name, made = make()); return made; };
/** The masks are only needed until the pictures are painted. */
export const forgetMasks = (): void => kept.clear();

export type Painted = Picture & { data: { width: number; height: number; data: Uint8ClampedArray } };
function coloured({ width, height, ink, tone }: Mask, first: Shade, second: Shade, pixelRatio = 1): Painted {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0, at = 0; i < ink.length; i++, at += 4) {
		for (let c = 0; c < 3; c++) data[at + c] = first[c] + (second[c] - first[c]) * tone[i];
		data[at + 3] = ink[i] * 255;
	}
	return { data: { width, height, data }, pixelRatio };
}
const darker = (colour: Shade, by: number): Shade => [colour[0] - by, colour[1] - by, colour[2] - by];

const PAPER = 512;
/** Handmade paper: faintly cloudy, with long fibres lying in it, some paler and some darker than the sheet. */
export function paper(colour: Shade, strength: number): Painted {
	const sheet = once("paper", () => {
		const fibres = new Float32Array(PAPER * PAPER);
		for (let fibre = 0; fibre < 150; fibre++) {
			const roll = (n: number) => chance(fibre, n, 77);
			let x = roll(0) * PAPER, y = roll(1) * PAPER, way = roll(2) * Math.PI * 2;
			const bend = (roll(3) - 0.5) * 0.05, length = 25 + roll(4) ** 2 * 130, tone = roll(5) < 0.55 ? -7 : 9;
			for (let step = 0; step < length; step++) {
				x += Math.cos(way); y += Math.sin(way); way += bend + (chance(fibre, step, 78) - 0.5) * 0.16;
				// Shared between the four pixels it touches, so it is a soft thread and not a staircase.
				const x0 = Math.floor(x), y0 = Math.floor(y), end = Math.min(1, step / 12, (length - step) / 12);
				for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) fibres[((y0 + dy) & (PAPER - 1)) * PAPER + ((x0 + dx) & (PAPER - 1))] += tone * (dx ? x - x0 : 1 - x + x0) * (dy ? y - y0 : 1 - y + y0) * end;
			}
		}
		return mask(PAPER, PAPER, (u, v, i) => [1, (fibres[i] + (cloudy(u, v, 4, 5) - 0.5) * 11 + (chance(i, 0, 9) - 0.5) * 3) / 32]);
	});
	return coloured(sheet, colour, darker(colour, 32 * strength));
}

const WASH = 256;
/** A wash of thin ink that dried unevenly: a little darker here, a little paler there. With `trees`, some of them as well, each a few soft dabs. */
export function wash(colour: Shade, uneven: number, seed: number, dabs = colour, trees = 0): Painted {
	const clouds = once("clouds", () => mask(WASH, WASH, (u, v) => [1, cloudy(u, v, 3, 31)])), painted = coloured(clouds, darker(colour, -uneven / 2), darker(colour, uneven / 2)), { data } = painted.data;
	for (let tree = 0; tree < trees; tree++) {
		const big = 0.7 + 0.6 * chance(tree, 103, seed);
		for (let dab = 0; dab < 8; dab++) {
			const roll = (n: number) => chance(tree, dab * 5 + n, seed), way = roll(0) * Math.PI * 2, out = (1 + 5 * roll(1)) * big, wide = 1.8 + roll(2) * 2.3, strong = 0.2 + roll(3) * 0.6;
			const x = chance(tree, 101, seed) * WASH + Math.cos(way) * out, y = chance(tree, 102, seed) * WASH + Math.sin(way) * out;
			for (let py = Math.floor(y - wide); py <= y + wide; py++) for (let px = Math.floor(x - wide); px <= x + wide; px++) {
				const at = ((py & (WASH - 1)) * WASH + (px & (WASH - 1))) * 4, ink = strong * (1 - rise(0.3, 1, Math.hypot(px - x, py - y) / wide));
				for (let c = 0; c < 3; c++) data[at + c] += (dabs[c] - data[at + c]) * ink;
			}
		}
	}
	return painted;
}

/** How much of the height of a stroke's picture the ink fills: the rest is for its rough edge and stray bristles. */
export const BODY = 0.74;
/** From soaked (0) to nearly dry (the last). */
export const DRYNESS = [0, 0.5, 0.72, 0.84, 0.93, 1] as const;
/** Mapbox scales a stroke's picture to the line's width and keeps its shape, and leaves a hairline where it repeats: so it is long and low. */
const LONG = 512, TALL = 32;
/**
 * A brush stroke, seen along its length. The body is always solid where there is ink: strokes meet and overlap, and see-through ink would
 * show each join as a dark patch. Dry ones let the paper through in long streaks, more of it towards the edges, as bristles do.
 */
export function stroke(step: number, ink: Shade, thin: Shade): Painted {
	return coloured(once(`stroke ${step}`, () => {
		const dry = DRYNESS[step], seed = 60 + step * 10;
		const drops = step === 0 ? Array.from({ length: 13 }, (_, i) => ({ x: chance(i, 5, seed), y: (i % 2 ? 1 : -1) * (0.82 + chance(i, 6, seed) * 0.05), size: 0.6 + chance(i, 7, seed) * 0.6 })) : [];
		return mask(LONG, TALL, (u, v) => {
			const off = (v + 0.5 / TALL) * 2 - 1, side = off < 0 ? 0 : 0.5, across = Math.abs(off);
			// The edge wanders slowly, and in a dry stroke single bristles run along outside it.
			const edge = BODY + (noise(u, side, 10, 2, seed) - 0.5) * 0.07 + (noise(u, side, 66, 2, seed + 1) - 0.5) * (0.06 + dry * 0.06);
			const bristle = step ? noise(u, v, 6, 13, seed + 2) * 0.66 + noise(u, v, 17, 19, seed + 3) * 0.34 : 1;
			const gap = step ? rise(-0.07, 0.05, dry * (0.42 + 0.3 * across + (noise(u, 0, 8, 1, seed + 5) - 0.5) * 0.24) - bristle) : 0;
			let much = (1 - rise(edge - 0.06, edge + 0.05, across)) * (1 - gap);
			if (dry > 0.3) much = Math.max(much, (1 - rise(edge + 0.02, edge + 0.2, across)) * rise(0.66, 0.78, bristle));
			for (const drop of drops) { const dx = Math.abs(u - drop.x); much = Math.max(much, 1 - rise(drop.size - 0.5, drop.size + 0.5, Math.hypot(Math.min(dx, 1 - dx) * LONG, (off - drop.y) * TALL / 2))); }
			// Ink gathers at the edge of a wet stroke, and leaves the middle a touch thinner.
			return [much, step ? bristle * 0.4 : (1 - rise(0.1, 0.62, across)) * (0.2 + 0.4 * noise(u, v, 8, 6, seed + 6))];
		});
	}), ink, thin);
}

/** Ink let go into wet paper: strongest beside the stroke, fading outwards in feathers, with a faint line where the water stopped. */
export function bleed(colour: Shade): Painted {
	return coloured(once("bleed", () => mask(LONG, TALL * 2, (u, v) => {
		const off = (v + 0.25 / TALL) * 2 - 1, side = off < 0 ? 0 : 0.5, across = Math.abs(off);
		const reach = 0.68 + (noise(u, side, 20, 2, 51) - 0.5) * 0.14 + (noise(u, side, 60, 2, 52) - 0.5) * 0.18 + (noise(u, side, 128, 2, 53) - 0.5) * 0.2;
		return [Math.min(1, (1 - rise(reach * 0.35, reach, across)) * 0.7 + Math.max(0, 1 - Math.abs(across - reach + 0.03) / 0.045) * 0.14), 0];
	})), colour, colour);
}

const RING = 256;
/** Where the ring's stroke runs, as a share of half its picture. */
export const RING_AT = 0.8;
/**
 * The open circle painted in one breath (an enso), white so it can be tinted: begun wet beside the way ahead, dry by the time it comes
 * round again, and open at the front (the first rows of the picture), where the tip of the brush points out.
 */
export function ring(): Uint8ClampedArray {
	const white: Shade = [255, 255, 255];
	return coloured(mask(RING, RING, (u, v) => {
		const x = u * 2 - 1 + 1 / RING, y = v * 2 - 1 + 1 / RING, along = (Math.atan2(x, -y) / (Math.PI * 2) + 1) % 1, open = 0.085;
		const t = (along - open) / (1 - 2 * open);
		if (t < 0 || t > 1) return [0, 0];
		const thick = 0.135 * (1 - 0.5 * t) * rise(-0.02, 0.05, t) * (0.92 + 0.16 * noise(along, 0, 13, 1, 91)), at = RING_AT + 0.025 * Math.sin(along * 7);
		const off = (Math.hypot(x, y) - at) / thick, bristle = noise(along, Math.max(0, Math.min(0.999, off / 2 + 0.5)), 7, 9, 93);
		return [(1 - rise(0.86, 1.08, Math.abs(off))) * (1 - rise(-0.06, 0.06, rise(0.45, 1.1, t) * 0.85 - bristle)) * (1 - rise(0.985, 1, t)), 0];
	}), white, white).data.data;
}
export const RING_PIXELS = RING;
