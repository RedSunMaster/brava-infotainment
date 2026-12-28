/**
 * The pictures the deep sea is made of: the sandy floor and the coral growing on it. Every one is a list of round dots, each drawn on
 * a sheet whose edges join up (what runs off one side comes in at the other), so they repeat with no seam however they fall. Plain
 * numbers and no canvas, so they can be tested.
 */
type Colour = readonly [r: number, g: number, b: number];
export interface Dot { x: number; y: number; r: number; colour: Colour; /** How far its light reaches, in times its own size. */ glow?: number; alpha?: number }
export interface Sheet { width: number; height: number; data: Uint8ClampedArray }

/** Pixels across a sheet, and how many of them go to one of the map's: 256 across on the map, which divides a tile evenly. */
export const SHEET = 384, SHEET_RATIO = 1.5;

/** The same "random" numbers every time, so the floor is the same floor every day. */
export function dice(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const rgb = (hex: string): Colour => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as unknown as Colour;
const wrapped = (value: number, size: number) => ((value % size) + size) % size;

/** Draws the dots over a sheet that starts as `under`, a colour with how solid it is (0 to 1). */
export function drawSheet(size: number, dots: readonly Dot[], under: (x: number, y: number) => readonly [Colour, number]): Sheet {
	// Colours are kept multiplied by how solid they are until the end, as laying one over another needs.
	const ink = new Float32Array(size * size * 4);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
		const [colour, alpha] = under(x, y), i = (y * size + x) * 4;
		for (let c = 0; c < 3; c++) ink[i + c] = colour[c] * alpha;
		ink[i + 3] = alpha;
	}
	for (const { x, y, r, colour, glow = 0, alpha = 1 } of dots) {
		const reach = Math.max(r + 1, r * glow);
		for (let py = Math.floor(y - reach); py <= y + reach; py++) for (let px = Math.floor(x - reach); px <= x + reach; px++) {
			const away = Math.hypot(px - x, py - y);
			if (away > reach) continue;
			const body = Math.max(0, Math.min(1, r - away + 0.5)), halo = glow ? 0.3 * (1 - away / reach) ** 2 : 0;
			const solid = Math.max(body, halo) * alpha;
			if (!solid) continue;
			// Rounder with its top left a little lighter.
			const light = body ? 1 - 0.28 * ((px - x + py - y) / (r + 1)) : 1, i = (wrapped(py, size) * size + wrapped(px, size)) * 4;
			for (let c = 0; c < 3; c++) ink[i + c] = Math.min(255, colour[c] * light) * solid + ink[i + c] * (1 - solid);
			ink[i + 3] = solid + ink[i + 3] * (1 - solid);
		}
	}
	const data = new Uint8ClampedArray(ink.length);
	for (let i = 0; i < ink.length; i += 4) {
		const alpha = ink[i + 3];
		for (let c = 0; c < 3; c++) data[i + c] = alpha ? ink[i + c] / alpha : 0;
		data[i + 3] = alpha * 255;
	}
	return { width: size, height: size, data };
}

type Grow = (x: number, y: number, size: number, colour: Colour, tip: Colour, random: () => number) => Dot[];
/** Staghorn coral from above: branches that fork as they go out, each ending in a bright polyp. */
const staghorn: Grow = (x, y, size, colour, tip, random) => {
	const dots: Dot[] = [];
	const branch = (bx: number, by: number, angle: number, length: number, r: number, forks: number): void => {
		const steps = Math.ceil(length / 2.4);
		for (let i = 0; i < steps; i++) { angle += (random() - 0.5) * 0.3; bx += Math.cos(angle) * 2.4; by += Math.sin(angle) * 2.4; dots.push({ x: bx, y: by, r, colour }); }
		if (!forks) { dots.push({ x: bx, y: by, r: r + 1.1, colour: tip, glow: 4.5 }); return; }
		for (const side of [-1, 1]) branch(bx, by, angle + side * (0.35 + random() * 0.4), length * 0.72, r * 0.82, forks - 1);
	};
	const arms = 5, turn = random() * Math.PI;
	for (let i = 0; i < arms; i++) branch(x, y, turn + (i / arms) * Math.PI * 2 + (random() - 0.5) * 0.4, size * 0.42, 2.5, 2);
	return dots;
};
/** A round head of polyps, packed as seeds are in a sunflower. */
const head: Grow = (x, y, size, colour, tip, random) => {
	const many = Math.round((size / 3.6) ** 2 * 0.8), turn = random() * 6;
	return Array.from({ length: many }, (_, i) => {
		const out = Math.sqrt((i + 0.5) / many), angle = turn + i * 2.39996;
		return { x: x + Math.cos(angle) * out * size, y: y + Math.sin(angle) * out * size, r: 2.5 - out * 0.9, colour: i % 3 ? colour : tip, glow: i % 3 ? 2 : 3.5 };
	});
};
/** An anemone: a ring of soft arms with a light at the end of each. */
const anemone: Grow = (x, y, size, colour, tip, random) => {
	const arms = 11, turn = random() * 6, dots: Dot[] = [];
	for (let i = 0; i < arms; i++) {
		const bend = (random() - 0.5) * 0.7, long = size * (0.75 + random() * 0.25);
		for (let s = 0.28; s < 1; s += 0.09) { const angle = turn + (i / arms) * Math.PI * 2 + bend * s; dots.push({ x: x + Math.cos(angle) * s * long, y: y + Math.sin(angle) * s * long, r: 2.3 - s * 0.9, colour }); }
		const angle = turn + (i / arms) * Math.PI * 2 + bend;
		dots.push({ x: x + Math.cos(angle) * long, y: y + Math.sin(angle) * long, r: 2.4, colour: tip, glow: 3.5 });
	}
	return dots;
};
/** Five or so loose polyps. */
const polyps: Grow = (x, y, size, colour, tip, random) => Array.from({ length: 5 }, (_, i) => {
	const angle = random() * 6.3, out = Math.sqrt(random()) * size;
	return { x: x + Math.cos(angle) * out, y: y + Math.sin(angle) * out, r: 1.3 + random() * 1.3, colour: i ? colour : tip, glow: 4 };
});

interface Plant { grow: Grow; size: number; colours: readonly [body: string, tip: string][]; many: number }
/** Finds a place for each plant, clear of those already there, and grows it. */
export function reef(seed: number, plants: readonly Plant[], size = SHEET): Dot[] {
	const random = dice(seed), taken: { x: number; y: number; r: number }[] = [], dots: Dot[] = [];
	const across = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, size - d); };
	for (const { grow, size: big, colours, many } of plants) for (let n = 0; n < many; n++) for (let attempt = 0; attempt < 60; attempt++) {
		const x = random() * size, y = random() * size, r = big * (0.8 + random() * 0.4);
		if (taken.some(t => Math.hypot(across(t.x, x), across(t.y, y)) < (t.r + r) * 1.02)) continue;
		taken.push({ x, y, r });
		const [body, tip] = colours[n % colours.length];
		dots.push(...grow(x, y, r, rgb(body), rgb(tip), random));
		break;
	}
	return dots;
}

/** Sand in ripples, with the net of light that waves throw on it: whole waves across the sheet, so it joins up. */
export function floorAt(x: number, y: number, size = SHEET): number {
	const u = (x / size) * Math.PI * 2, v = (y / size) * Math.PI * 2;
	const bent = v * 9 + 1.5 * Math.sin(u * 2 + Math.sin(v)) + 0.9 * Math.sin(u * 3 - v * 2);
	const ripple = 0.5 + 0.5 * Math.sin(bent);
	const a = Math.sin(u * 3 + 1.8 * Math.sin(v * 2 + 1) + Math.sin(u * 2 - v)), b = Math.sin(v * 3 + 1.8 * Math.sin(u * 2) + Math.sin(v * 2 + u * 2));
	const net = Math.max(0, 1 - 3.4 * Math.abs(a * 0.6 + b * 0.6)) ** 2;
	return 0.35 * ripple ** 2 + 0.65 * net;
}
/** The running water of a road, along the picture from left to right: a soft bright middle with streaks of light winding either side of it. */
export function flow(colour: string, light: string, middle: number, width = 512, height = 32): Sheet {
	const data = new Uint8ClampedArray(width * height * 4), dim = rgb(colour), bright = rgb(light), whole = Math.PI * 2;
	const streaks = [[-0.62, 0.1, 1, 0.3, 2], [-0.36, 0.16, 2, 1.9, 1], [0.05, 0.2, 1, 4, 3], [0.38, 0.14, 2, 3.1, 2], [0.64, 0.1, 1, 5.2, 1]];
	for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
		const across = ((y + 0.5) / height) * 2 - 1, along = (x / width) * whole;
		let light1 = middle * Math.exp(-((across / 0.26) ** 2));
		for (const [at, sway, bends, turn, beats] of streaks) light1 = Math.max(light1, (0.25 + 0.6 * (0.5 + 0.5 * Math.sin(along * beats + turn * 2)) ** 2) * Math.exp(-(((across - at - sway * Math.sin(along * bends + turn)) / 0.09) ** 2)));
		const t = light1 * Math.min(1, (1 - Math.abs(across)) * 6), i = (y * width + x) * 4, shade = mix(dim, bright, t);
		for (let c = 0; c < 3; c++) data[i + c] = shade[c];
		data[i + 3] = 255 * Math.min(1, t * 1.15);
	}
	return { width, height, data };
}
const DEEP = rgb("#04222b"), LIT = rgb("#0c4350");
const mix = (a: Colour, b: Colour, t: number): Colour => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const VIOLET = ["#7a3fd0", "#d9a4ff"] as [string, string], PINK = ["#c23a86", "#ff9fd0"] as [string, string], ORANGE = ["#c9542c", "#ffb27a"] as [string, string], INDIGO = ["#3d3fa8", "#93a0ff"] as [string, string], TEAL = ["#14695f", "#4fd8b4"] as [string, string];
/** Buildings: rock with lighter crusts, pocked, and a few polyps here and there. Half the size of the others: no building is as big as those. */
function rock(light: number): Sheet {
	const size = SHEET / 2, random = dice(71), at = (hex: string): Colour => mix([0, 0, 0], rgb(hex), light);
	const some = (many: number, dot: () => Omit<Dot, "x" | "y">): Dot[] => Array.from({ length: many }, () => ({ x: random() * size, y: random() * size, ...dot() }));
	return drawSheet(size, [
		...some(24, () => ({ r: 8 + random() * 18, colour: at("#2c5865"), alpha: 0.14 })), ...some(18, () => ({ r: 5 + random() * 12, colour: at("#0a1c22"), alpha: 0.2 })),
		...some(105, () => ({ r: 0.8 + random() * 1.6, colour: at("#07161b"), alpha: 0.55 })), ...some(65, () => ({ r: 0.7 + random() * 1.1, colour: at("#4c838e"), alpha: 0.5 })),
		...reef(72, [{ grow: polyps, size: 10, colours: [["#8a3566", "#e58cba"], ["#5c3a9a", "#b79cf0"], ["#8f4a2a", "#f0a878"]], many: 3 }], size),
	], () => [at("#14323c"), 1]);
}
const haze = (hex: string, alpha: number) => { const colour = rgb(hex); return () => [colour, alpha] as const; };
/** What covers each kind of ground, drawn when the style is first used. */
export const SHEETS = {
	floor: () => { const random = dice(3); return drawSheet(SHEET, Array.from({ length: 70 }, () => ({ x: random() * SHEET, y: random() * SHEET, r: 0.6 + random() * 0.7, colour: rgb("#2a7480"), alpha: 0.6 })), (x, y) => [mix(DEEP, LIT, floorAt(x, y)), 1]); },
	/** Parks and playing fields. */
	garden: () => drawSheet(SHEET, reef(11, [{ grow: staghorn, size: 44, colours: [VIOLET, PINK], many: 6 }, { grow: head, size: 17, colours: [PINK, VIOLET], many: 5 }, { grow: polyps, size: 13, colours: [VIOLET, PINK], many: 14 }]), haze("#34186a", 0.3)),
	/** Woods: the same, further from the light. */
	thicket: () => drawSheet(SHEET, reef(23, [{ grow: staghorn, size: 40, colours: [INDIGO, TEAL], many: 7 }, { grow: polyps, size: 12, colours: [TEAL, INDIGO], many: 14 }]), haze("#0d1f4c", 0.32)),
	/** Shops, offices and factories. */
	reef: () => drawSheet(SHEET, reef(37, [{ grow: anemone, size: 27, colours: [ORANGE, PINK], many: 7 }, { grow: head, size: 19, colours: [ORANGE, PINK], many: 7 }, { grow: polyps, size: 12, colours: [ORANGE], many: 14 }]), haze("#5a231c", 0.28)),
	/** Where people live. */
	town: () => drawSheet(SHEET, reef(53, [{ grow: head, size: 11, colours: [PINK, VIOLET, ORANGE], many: 9 }, { grow: polyps, size: 14, colours: [PINK, VIOLET, ORANGE, VIOLET], many: 26 }]), haze("#3b1642", 0.2)),
	rock: () => rock(1),
	/** For the night, when the map's own light cannot reach a picture to dim it. */
	"rock-dark": () => rock(0.62),
	/** Currents: motorways, main and connecting roads, and streets. */
	"flow-fast": () => flow("#5fe3dc", "#f2fffb", 0.95),
	"flow-main": () => flow("#4ccfce", "#c9fff6", 0.85),
	"flow-slow": () => flow("#319ca6", "#86dedd", 0.6),
	/** A town seen from far away. */
	colony: () => drawSheet(96, [...staghorn(48, 48, 32, rgb(PINK[0]), rgb(PINK[1]), dice(8)), ...head(48, 48, 13, rgb(ORANGE[0]), rgb(ORANGE[1]), dice(4))], () => [[0, 0, 0], 0]),
};
