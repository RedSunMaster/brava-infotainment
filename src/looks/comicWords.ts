/**
 * The words that burst out beside the car: when one comes (Shouts), its hand-made letters, and the balloon it is drawn in. The letters
 * are pen strokes and not a font, so they are the same on every computer.
 */
export type Word = "SCREECH!" | "WHOOSH!";
export type Point = readonly [x: number, y: number];

/** Metres per second squared. Ordinary driving stays inside these. */
export const BRAKING_HARD = -3.2, SPEEDING_UP_HARD = 2.6;
/** Beyond this it is a bad fix, not the car. */
const IMPOSSIBLE = 14;
export const SHOWN_S = 1.2, REST_S = 4;
/** It has to ease off to this much of the limit before the same thing is worth another word. */
const EASED = 0.6;
const POP_S = 0.22, GO_S = 0.16;

/** Which word is up, and how big it is this moment. It never nags: one word for one push of the pedal, and a rest after each. */
export class Shouts {
	word: Word | null = null;
	private age = 0;
	private rest = 0;
	private said: Word | null = null;

	update(dt: number, accel: number): void {
		this.rest = Math.max(0, this.rest - dt);
		if (this.word) {
			this.age += dt;
			if (this.age >= SHOWN_S) { this.word = null; this.rest = REST_S; }
		}
		if ((this.said === "SCREECH!" && accel > BRAKING_HARD * EASED) || (this.said === "WHOOSH!" && accel < SPEEDING_UP_HARD * EASED)) this.said = null;
		const word = Math.abs(accel) > IMPOSSIBLE ? null : accel < BRAKING_HARD ? "SCREECH!" : accel > SPEEDING_UP_HARD ? "WHOOSH!" : null;
		if (!word || this.word || this.rest > 0 || word === this.said) return;
		this.word = this.said = word;
		this.age = 0;
	}
	/** 0 (gone) to 1, and a little over 1 on the bounce. */
	get size(): number {
		if (!this.word) return 0;
		const left = SHOWN_S - this.age;
		if (left < GO_S) return Math.max(0, left / GO_S);
		const t = Math.min(1, this.age / POP_S) - 1;
		return 1 + 2.7 * t ** 3 + 1.7 * t ** 2;
	}
	/** Radians: it shakes as it lands and then settles. */
	get tilt(): number { return this.word ? 0.16 * Math.exp(-this.age * 5) * Math.cos(this.age * 26) : 0; }
}

/** How wide each letter is, and its strokes: down from the top (0) to the bottom (1), as the middle of a thick pen goes. */
const LETTERS: Record<string, { wide: number; strokes: readonly (readonly Point[])[] }> = {
	S: { wide: 0.6, strokes: [[[0.6, 0.14], [0.32, 0], [0.03, 0.15], [0.08, 0.42], [0.54, 0.58], [0.58, 0.86], [0.28, 1], [0, 0.86]]] },
	C: { wide: 0.6, strokes: [[[0.6, 0.18], [0.36, 0], [0.08, 0.18], [0, 0.5], [0.08, 0.82], [0.36, 1], [0.6, 0.82]]] },
	R: { wide: 0.6, strokes: [[[0, 1], [0, 0], [0.42, 0], [0.58, 0.14], [0.56, 0.4], [0.38, 0.54], [0, 0.54]], [[0.26, 0.54], [0.6, 1]]] },
	E: { wide: 0.52, strokes: [[[0.52, 0], [0, 0], [0, 1], [0.52, 1]], [[0, 0.5], [0.42, 0.5]]] },
	H: { wide: 0.58, strokes: [[[0, 0], [0, 1]], [[0.58, 0], [0.58, 1]], [[0, 0.5], [0.58, 0.5]]] },
	W: { wide: 0.88, strokes: [[[0, 0], [0.2, 1], [0.44, 0.3], [0.68, 1], [0.88, 0]]] },
	O: { wide: 0.66, strokes: [[[0.33, 0], [0.08, 0.18], [0, 0.5], [0.08, 0.82], [0.33, 1], [0.58, 0.82], [0.66, 0.5], [0.58, 0.18], [0.33, 0], [0.08, 0.18]]] },
	"!": { wide: 0.1, strokes: [[[0.08, 0], [0.04, 0.6]], [[0.03, 0.97], [0.03, 1]]] },
};
/** How thick the pen is, for letters 1 high. */
export const PEN = 0.25;
const GAP = 0.4;

/** The strokes of a word, round the middle of it, letters about 1 high: growing towards the end, and each a little out of line. */
export function layWord(word: string): { strokes: Point[][]; wide: number } {
	const strokes: Point[][] = [];
	let x = 0;
	[...word].forEach((letter, i) => {
		const { wide, strokes: drawn } = LETTERS[letter], size = 0.88 + (0.34 * i) / (word.length - 1), drop = i % 2 ? 0.05 : -0.05, lean = i % 2 ? 0.05 : -0.04;
		for (const line of drawn) strokes.push(line.map(([px, py]) => [x + (px - (py - 0.5) * (0.14 + lean)) * size, (py - 0.5) * size + drop] as const));
		x += (wide + GAP) * size;
	});
	const all = strokes.flat().map(([px]) => px), left = Math.min(...all), right = Math.max(...all);
	return { strokes: strokes.map(line => line.map(([px, py]) => [px - (left + right) / 2, py] as const)), wide: right - left };
}

/** A jagged starburst round 0, 0, reaching `wide` and `high` to each side: long and short spikes, none quite like the next. It is fuller than an oval, so a word fits in it. */
export function burst(spikes: number, wide: number, high: number, deep = 0.72): Point[] {
	return Array.from({ length: spikes * 2 }, (_, i) => {
		const out = i % 2 ? deep * (0.96 + 0.06 * Math.sin(i * 2.3)) : 0.93 + 0.07 * Math.sin(i * 4.1 + 1), angle = (Math.PI * (i + 0.18 * Math.sin(i * 1.7))) / spikes;
		const full = (v: number) => Math.sign(v) * Math.abs(v) ** 0.75;
		return [full(Math.cos(angle)) * wide * out, full(Math.sin(angle)) * high * out] as const;
	});
}
export const svgPath = (line: readonly Point[], closed = false): string => `M${line.map(([x, y]) => `${+x.toFixed(2)} ${+y.toFixed(2)}`).join("L")}${closed ? "Z" : ""}`;

/** Half the balloon's width and height, in the car's units (the car is about 6 wide), and the clear space between it and the car. */
export const BALLOON = { wide: 15.5, high: 7.2 } as const;
const CLEAR = 6;
/**
 * On the ground, clockwise from the way the car goes. Straight to its right would be 90. A little further round, and it is well clear of the
 * road ahead whichever way that goes. Always the same side, so the car's canvas need not have room for it on the other.
 */
const BESIDE = (104 * Math.PI) / 180;

/**
 * Where on the screen the middle of the balloon goes, from the car: how far to the right and up, in the car's units, for a car that points
 * `onScreen` degrees clockwise from the top of the screen on a map tilted by `pitch` radians.
 */
export function balloonAt(onScreen: number, pitch: number): Point {
	const to = (onScreen * Math.PI) / 180 + BESIDE, across = Math.sin(to), up = Math.cos(to) * Math.cos(pitch), long = Math.hypot(across, up);
	const away = (CLEAR + long / Math.hypot(across / BALLOON.wide, up / BALLOON.high)) / long;
	return [across * away, up * away];
}

const LOOKS: Record<Word, { paper: string; dots: string; letters: string }> = {
	"SCREECH!": { paper: "#ffdd1f", dots: "#ff9d1c", letters: "#ee1c25" },
	"WHOOSH!": { paper: "#ffffff", dots: "#7fd4ff", letters: "#1273de" },
};
const INK = "#16121c";
/** Pixels of the picture for each of the car's units: about three for one on the screen, so it is sharp zoomed in as well. */
const DETAIL = 15;

/** The balloon with its word, ready to be shown: a picture as wide and high as BALLOON. */
export function drawBalloon(word: Word): OffscreenCanvas {
	const { paper, dots, letters } = LOOKS[word], wide = BALLOON.wide * 2 * DETAIL, high = BALLOON.high * 2 * DETAIL;
	const canvas = new OffscreenCanvas(wide, high), pen = canvas.getContext("2d")!;
	const trace = (line: readonly Point[], closed = false) => { pen.beginPath(); line.forEach(([x, y], i) => i ? pen.lineTo(x, y) : pen.moveTo(x, y)); if (closed) pen.closePath(); };
	pen.lineJoin = "miter";
	pen.miterLimit = 5;
	const drop = 0.45 * DETAIL, edge = 0.6 * DETAIL;
	const star = burst(14, wide / 2 - drop - edge, high / 2 - drop - edge, 0.78);
	pen.translate(wide / 2, high / 2);
	pen.fillStyle = pen.strokeStyle = INK;
	pen.lineWidth = edge;
	// The hard shadow, then the paper with its ink edge.
	pen.save(); pen.translate(drop, drop); trace(star, true); pen.fill(); pen.stroke(); pen.restore();
	pen.save(); pen.translate(-drop / 2, -drop / 2); trace(star, true); pen.fillStyle = paper; pen.fill(); pen.clip();
	// Dots that grow towards the edge.
	pen.fillStyle = dots;
	const step = 0.8 * DETAIL;
	for (let row = -20; row <= 20; row++) for (let i = -30; i <= 30; i++) {
		const x = (i + (row % 2 ? 0.5 : 0)) * step, y = (row * step) / 2, out = Math.hypot(x / (wide / 2), y / (high / 2));
		if (out > 0.42 && out < 1.1) { pen.beginPath(); pen.arc(x, y, step * Math.min(0.46, (out - 0.42) * 0.9), 0, 7); pen.fill(); }
	}
	pen.restore();
	pen.save(); pen.translate(-drop / 2, -drop / 2); trace(star, true); pen.stroke(); pen.restore();
	const laid = layWord(word), size = (wide * 0.67) / laid.wide;
	const write = (x: number, y: number, thick: number, colour: string) => {
		pen.save(); pen.translate(x - drop / 2, y - drop / 2); pen.scale(size, size); pen.lineWidth = thick; pen.strokeStyle = colour; pen.lineCap = "square";
		for (const line of laid.strokes) { trace(line); pen.stroke(); }
		pen.restore();
	};
	write(drop * 0.7, drop * 0.7, PEN + 0.2, INK); write(0, 0, PEN + 0.2, INK); write(0, 0, PEN, letters);
	return canvas;
}
