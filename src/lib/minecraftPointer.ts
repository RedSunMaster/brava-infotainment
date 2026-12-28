import * as THREE from "three";
import type { PuckModel } from "./pacmanModel";

/**
 * The Minecraft style's car: the white pointer that marks you on the game's maps, pixel for pixel, flat on the ground. The top of
 * the drawing is the front of the car.
 */
export const POINTER = [
	"..K..",
	".KDK.",
	".KGK.",
	"KGWGK",
	"KWWWK",
	"KGWGK",
	"KDGDK",
	".KKK.",
] as const;
/** The game's own black, two greys and white. */
export const POINTER_COLOURS: Record<string, string> = { K: "#000000", D: "#bcbcbc", G: "#e0e0e0", W: "#ffffff" };
const shadeOf = (pixel: string): number | undefined => POINTER_COLOURS[pixel] && parseInt(POINTER_COLOURS[pixel].slice(1, 3), 16) / 255;
/** How big a pixel is, in the scene's units: a little more than a block of the map at the usual zoom, so it is found at a glance. */
const PIXEL = 1.35;

export function createPointer(): PuckModel {
	const corners: number[] = [], colours: number[] = [];
	const middle = POINTER[0].length / 2, half = POINTER.length / 2;
	POINTER.forEach((row, down) => [...row].forEach((pixel, across) => {
		const shade = shadeOf(pixel);
		if (shade === undefined) return;
		// Seen from above with the front (+Z) up the screen, +X is to the left.
		const left = (middle - across) * PIXEL, right = left - PIXEL, front = (half - down) * PIXEL, back = front - PIXEL;
		for (const [x, z] of [[left, front], [left, back], [right, back], [left, front], [right, back], [right, front]]) { corners.push(x, 0.05, z); colours.push(shade, shade, shade); }
	}));
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(corners, 3));
	geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
	const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
	const group = new THREE.Group();
	group.add(new THREE.Mesh(geometry, material));
	group.visible = false;
	return { group, still: true, update: () => { /* It has nothing to move. */ }, dispose: () => { geometry.dispose(); material.dispose(); } };
}
