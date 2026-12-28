/**
 * The star field behind the Constellations map, drawn here tile by tile. A pattern would jump back to its first size at every whole
 * zoom. These stars have a place on the Earth instead: zooming in, the ones on screen swell and faint new ones come up between them.
 */
import type { SourceSpecification } from "mapbox-gl";
import type { TileAddress } from "../lib/blockMap";
import { endFades } from "../lib/drawnTiles";

/** Pixels across a tile, which covers as many on the screen at a whole zoom: twice the usual, because every tile costs time in every frame. */
export const SKY_PIXELS = 1024;
/** The sky where there is no mist, and under the tiles until they are drawn. */
export const SKY = [5, 7, 20] as const;

/** A number from 0 to 1 that is always the same for the same place. */
export function chance(x: number, y: number, z: number, n = 0): number {
	let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177) ^ Math.imul(n | 0, 1103515245);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h = Math.imul(h ^ (h >>> 16), 2246822519);
	return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export interface SkyStar { /** Pixels from the tile's corner. */ x: number; y: number; radius: number; /** 0 to 1. */ light: number; /** Red, green and blue. */ colour: string; /** Bright enough for a glow and a cross. */ bright: boolean }
/** Stars that belong to each tile and first show there. */
const NEW_STARS = 900;
/** What a star is like in the tile it first shows in, then one zoom closer, and so on until it is gone. */
const RADIUS = [0.7, 0.9, 1.15, 1.5, 1.8], LIGHT = [0.62, 0.85, 1, 0.9, 0.4];
/** No star is nearer than this to the edge of the tile it belongs to (as a part of it), so none is cut off by a neighbour that does not know of it. */
const MARGIN = 0.011;
const COLOURS = ["190,210,255", "214,226,255", "255,255,255", "255,255,255", "214,226,255", "255,238,204", "255,212,170", "206,190,255"];

/** Every star in a tile: its own, and those of the tiles above it that fall here. */
export function starsIn({ z, x, y }: TileAddress): SkyStar[] {
	const stars: SkyStar[] = [];
	for (let age = Math.min(z, RADIUS.length - 1); age >= 0; age--) {
		const up = 2 ** age, tx = Math.floor(x / up), ty = Math.floor(y / up), tz = z - age;
		for (let i = 0; i < NEW_STARS; i++) {
			const inset = (n: number) => MARGIN + chance(tx, ty, tz, i * 5 + n) * (1 - 2 * MARGIN);
			const across = inset(0), down = inset(1), px = ((tx + across) * up - x) * SKY_PIXELS, py = ((ty + down) * up - y) * SKY_PIXELS;
			if (px < -10 || py < -10 || px > SKY_PIXELS + 10 || py > SKY_PIXELS + 10) continue;
			// Most of them are in the milky way.
			if (chance(tx, ty, tz, i * 5 + 4) > 0.5 + 0.5 * milkyWay({ z: tz, x: tx, y: ty }, across, down)) continue;
			// Many faint ones and a few bright, as in the real sky.
			const size = chance(tx, ty, tz, i * 5 + 2) ** 4, light = Math.min(1, LIGHT[age] * (0.55 + 0.75 * size));
			stars.push({ x: px, y: py, radius: RADIUS[age] * (0.7 + 0.8 * size), light, colour: COLOURS[Math.floor(chance(tx, ty, tz, i * 5 + 3) * COLOURS.length)], bright: size > 0.72 && age > 0 });
		}
	}
	return stars;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
/** Soft hills and dips, 0 to 1, that run on from tile to tile: one hill or so for every tile of zoom `z`. */
function hills(x: number, y: number, z: number, n: number): number {
	// Round the back of the Earth they join up again.
	const round = 2 ** Math.max(0, z);
	const left = Math.floor(x), top = Math.floor(y), fx = smooth(x - left), fy = smooth(y - top), at = (dx: number, dy: number) => chance((left + dx + round) % round, top + dy, z, 900 + n);
	return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
}
/** Mist is made this coarsely and stretched. */
const MIST = 64;
/** Hills this many zooms above the tile, four to a tile, two, one and a half, and how much each counts. */
const OCTAVES = [[-2, 0.16], [-1, 0.24], [0, 0.32], [1, 0.28]] as const;
const cloud = ({ z, x, y }: TileAddress, across: number, down: number, n: number) => OCTAVES.reduce((sum, [up, weight]) => sum + weight * hills((x + across) * 2 ** -up, (y + down) * 2 ** -up, z - up, n), 0);
/** How far into the milky way a point of a tile is (0 to 1 across and down): a band of light along where the hills are at half height, so it winds about. */
export const milkyWay = (at: TileAddress, across: number, down: number): number => Math.max(0, 1 - Math.abs(cloud(at, across, down, 0) - 0.5) / 0.17) ** 1.3;
/** The sky's colour there: dark blue, and in the milky way violet or blue. */
export function mistAt(at: TileAddress, across: number, down: number): [number, number, number] {
	const band = milkyWay(at, across, down), violet = Math.max(0, Math.min(1, (cloud(at, across, down, 1) - 0.35) / 0.3));
	return [SKY[0] + band * (12 + 22 * violet), SKY[1] + band * (24 - 10 * violet), SKY[2] + band * 40];
}

function drawSky(at: TileAddress, mist: OffscreenCanvas): ImageBitmap {
	const size = MIST + 2, fog = mist.getContext("2d")!, pixels = fog.createImageData(size, size);
	// One more all round, so the stretching blends the same way on both sides of a join.
	for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) pixels.data.set([...mistAt(at, (column - 0.5) / MIST, (row - 0.5) / MIST), 255], (row * size + column) * 4);
	fog.putImageData(pixels, 0, 0);
	const canvas = new OffscreenCanvas(SKY_PIXELS, SKY_PIXELS), draw = canvas.getContext("2d")!;
	draw.imageSmoothingQuality = "high";
	const step = SKY_PIXELS / MIST;
	draw.drawImage(mist, -step, -step, size * step, size * step);
	for (const { x, y, radius, light, colour, bright } of starsIn(at)) {
		if (bright) {
			const glow = draw.createRadialGradient(x, y, 0, x, y, 9);
			glow.addColorStop(0, `rgba(${colour},${0.4 * light})`); glow.addColorStop(1, `rgba(${colour},0)`);
			draw.fillStyle = glow;
			draw.fillRect(x - 9, y - 9, 18, 18);
			draw.fillStyle = `rgba(${colour},${0.45 * light})`;
			draw.fillRect(x - 5, y - 0.3, 10, 0.6); draw.fillRect(x - 0.3, y - 5, 0.6, 10);
		}
		draw.fillStyle = `rgba(${colour},${light})`;
		draw.beginPath(); draw.arc(x, y, radius, 0, 2 * Math.PI); draw.fill();
	}
	return canvas.transferToImageBitmap();
}

/** The source the map asks for tiles of sky. They are drawn one at a time with a breath between, so a screenful does not hold up a tap. */
export function skySource(): SourceSpecification {
	let turn = Promise.resolve(), mist: OffscreenCanvas | undefined;
	return {
		type: "custom", dataType: "raster", tileSize: SKY_PIXELS, minzoom: 0, maxzoom: 17,
		...endFades,
		loadTile: (at: TileAddress, { signal }: { signal: AbortSignal }) => new Promise<ImageBitmap | undefined>(resolve => {
			turn = turn.then(async () => {
				if (signal.aborted) { resolve(undefined); return; }
				await new Promise(go => setTimeout(go, 3));
				mist ??= new OffscreenCanvas(MIST + 2, MIST + 2);
				resolve(drawSky(at, mist));
			}).catch(() => resolve(undefined));
		}),
	} as unknown as SourceSpecification;
}
