/**
 * The circuit board's patterns and small parts, drawn straight into pixels. Every pattern wraps round at its edges, so its copies meet
 * without a seam: whatever leaves on the right comes in on the left.
 */
import type { Picture } from "./layeredLook";

type Colour = readonly [r: number, g: number, b: number, a?: number];
type Point = readonly [x: number, y: number];

/** A picture being drawn. `wraps` for one that is laid side by side. */
export class Board {
	readonly data: Uint8ClampedArray;
	constructor(readonly width: number, readonly height: number, private readonly wraps: boolean, ground?: Colour) {
		this.data = new Uint8ClampedArray(width * height * 4);
		if (ground) for (let i = 0; i < this.data.length; i += 4) this.data.set([ground[0], ground[1], ground[2], 255 * (ground[3] ?? 1)], i);
	}
	/** Colours every pixel whose middle is inside, softly at the edge. `far` is how far outside the shape a point is, less than 0 within it. */
	private shape([x0, y0, x1, y1]: readonly number[], [r, g, b, a = 1]: Colour, far: (x: number, y: number) => number): void {
		const { width: w, height: h, data } = this;
		for (let y = Math.floor(y0 - 1); y <= y1 + 1; y++) for (let x = Math.floor(x0 - 1); x <= x1 + 1; x++) {
			if (!this.wraps && (x < 0 || y < 0 || x >= w || y >= h)) continue;
			const cover = Math.max(0, Math.min(1, 0.5 - far(x + 0.5, y + 0.5))) * a;
			if (cover <= 0) continue;
			const i = ((((y % h) + h) % h) * w + (((x % w) + w) % w)) * 4, under = (data[i + 3] / 255) * (1 - cover), all = cover + under;
			data[i] = (r * cover + data[i] * under) / all; data[i + 1] = (g * cover + data[i + 1] * under) / all; data[i + 2] = (b * cover + data[i + 2] * under) / all;
			data[i + 3] = all * 255;
		}
	}
	disc([x, y]: Point, radius: number, colour: Colour): void {
		this.shape([x - radius, y - radius, x + radius, y + radius], colour, (px, py) => Math.hypot(px - x, py - y) - radius);
	}
	box([x, y]: Point, halfWide: number, halfHigh: number, corner: number, colour: Colour): void {
		this.shape([x - halfWide, y - halfHigh, x + halfWide, y + halfHigh], colour, (px, py) => {
			const dx = Math.abs(px - x) - halfWide + corner, dy = Math.abs(py - y) - halfHigh + corner;
			return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - corner;
		});
	}
	/** A solid track with round ends and bends, piece by piece, so that only the pixels near it are looked at. */
	track(points: readonly Point[], width: number, colour: Colour): void {
		const half = width / 2;
		for (let i = 1; i < points.length; i++) {
			const [ax, ay] = points[i - 1], [tx, ty] = points[i], bx = tx - ax, by = ty - ay, long = bx * bx + by * by || 1;
			this.shape([Math.min(ax, tx) - half, Math.min(ay, ty) - half, Math.max(ax, tx) + half, Math.max(ay, ty) + half], colour, (px, py) => {
				const t = Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / long)), dx = px - ax - bx * t, dy = py - ay - by * t;
				return Math.sqrt(dx * dx + dy * dy) - half;
			});
		}
	}
	picture(pixelRatio = 2): Picture { return { data: { width: this.width, height: this.height, data: this.data }, pixelRatio }; }
}

/** The same path, moved sideways by `by` all along, keeping its corners: how tracks run next to each other. */
export function beside(path: readonly Point[], by: number): Point[] {
	const across = path.slice(1).map(([x, y], i) => { const dx = x - path[i][0], dy = y - path[i][1], long = Math.hypot(dx, dy) || 1; return [-dy / long, dx / long]; });
	return path.map(([x, y], i) => {
		const a = across[Math.max(0, i - 1)], b = across[Math.min(across.length - 1, i)], grow = by / (1 + a[0] * b[0] + a[1] * b[1]);
		return [x + (a[0] + b[0]) * grow, y + (a[1] + b[1]) * grow];
	});
}

const MASK: Colour = [9, 45, 36], TRACE: Colour = [17, 63, 50], VIA: Colour = [38, 88, 68], HOLE: Colour = [4, 22, 18];
export const GROUND_SIZE = 512;
/** Bundles of tracks: the first one's way, and how many run beside it. Some leave over one edge and come back in over the other. */
const BUNDLES: readonly (readonly [tracks: number, path: readonly Point[]])[] = [
	[5, [[30, 60], [170, 60], [250, 140], [420, 140]]],
	[4, [[470, 200], [470, 330], [400, 400], [400, 560]]],
	[3, [[60, 210], [60, 300], [140, 380], [290, 380]]],
	[3, [[210, 220], [350, 220], [390, 260], [390, 330]]],
	[4, [[40, 440], [130, 440], [190, 500], [330, 500]]],
];

/** The bare board: green lacquer with thin tracks under it, and the small holes they end in. */
function ground(): Picture {
	const board = new Board(GROUND_SIZE, GROUND_SIZE, true, MASK), gap = 13;
	for (const [tracks, path] of BUNDLES) for (let i = 0; i < tracks; i++) {
		const line = beside(path, i * gap);
		board.track(line, 3.4, TRACE);
		for (const end of [line[0], line[line.length - 1]]) { board.disc(end, 5.4, VIA); board.disc(end, 2.2, HOLE); }
	}
	for (const at of [[130, 130], [300, 60], [480, 60], [250, 300], [320, 440], [150, 260], [480, 470], [20, 360]] as Point[]) { board.disc(at, 5.4, VIA); board.disc(at, 2.2, HOLE); }
	return board.picture();
}
/** Lines both ways at 45 degrees, `gap` pixels apart. */
function hatch(size: number, gap: number, width: number, under: Colour, line: Colour): Picture {
	const board = new Board(size, size, true, under);
	for (let at = 0; at < size; at += gap) { board.track([[at, 0], [at + size, size]], width, line); board.track([[at, size], [at + size, 0]], width, line); }
	return board.picture();
}
/** A flat cable: grey strands, the first one red. Drawn across the line it follows. */
function ribbon(): Picture {
	const strands = 6, each = 8, board = new Board(16, strands * each, true, [16, 24, 28]);
	for (let i = 0; i < strands; i++) board.track([[0, (i + 0.5) * each], [16, (i + 0.5) * each]], 5.4, i ? [118, 130, 136] : [214, 74, 66]);
	return board.picture();
}
/** A round of solder with a hole through it. */
function pad(): Picture {
	const board = new Board(64, 64, false), middle: Point = [32, 32];
	board.disc(middle, 30, [4, 26, 21]); board.disc(middle, 25, [232, 180, 84]); board.disc(middle, 21, [250, 214, 138]); board.disc(middle, 11, [3, 16, 13]);
	return board.picture();
}
/** A small lamp in its holder. Blue-white, never red, amber or green: it marks the traffic lights and must not seem to say what they show. */
function lamp(): Picture {
	const board = new Board(96, 96, false), middle: Point = [48, 48];
	for (let r = 46; r > 24; r -= 2) board.disc(middle, r, [120, 150, 255, 0.045]);
	board.box(middle, 21, 21, 6, [8, 12, 24]); board.box(middle, 18, 18, 4, [226, 232, 244]); board.disc(middle, 14, [92, 118, 255]); board.disc(middle, 10, [176, 196, 255]); board.disc(middle, 6, [255, 255, 255]);
	return board.picture();
}
/** Rows of round holes in a shield can. */
function holes(): Picture {
	const board = new Board(288, 192, false);
	for (let y = 24; y < 192; y += 48) for (let x = 24; x < 288; x += 48) board.disc([x, y], 7.5, [29, 36, 38]);
	return board.picture(4);
}
export const circuitPictures = (): Record<string, Picture> => ({
	ground: ground(), pour: hatch(48, 12, 2.6, [10, 41, 30], [66, 65, 35]), plane: hatch(32, 8, 1.2, [4, 24, 42], [15, 52, 74]), deep: new Board(8, 8, true, [6, 29, 48]).picture(), ribbon: ribbon(), pad: pad(), lamp: lamp(), holes: holes(),
});
