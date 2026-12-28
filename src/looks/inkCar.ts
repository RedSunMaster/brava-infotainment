import * as THREE from "three";
import type { Motion, PuckModel } from "../lib/pacmanModel";
import { noise, ring, RING_AT, RING_PIXELS, rise } from "./inkPaint";

/**
 * The ink style's car: the brush that paints the road. Its bristles lie on the paper with the tip pointing the way, its bamboo handle
 * leans back towards the driver, and a red ring painted round it finds it at a glance.
 */

/** Whether the ink is the pale one for the night. Set by the style, as a car is not told the time. */
export const brushInk = { dark: false };

const screen = (hex: number): THREE.Color => new THREE.Color().setRGB(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, THREE.LinearSRGBColorSpace);
const COLOURS = {
	day: { ink: screen(0x232229), shine: screen(0x9aa0b4), rim: screen(0xfaf5e8), red: screen(0xcf2f1d) },
	night: { ink: screen(0x8f8c86), shine: screen(0x4a4a50), rim: screen(0x141730), red: screen(0xe2513b) },
};

/** Where the bristles leave the handle, and where their tip rests. Front is +Z, and +X is to the left. */
const ROOT = new THREE.Vector3(-0.35, 1.9, -1.5);
export const TIP_Z = 5.5;
const HANDLE = new THREE.Vector3(-0.36, 0.3, -0.88).normalize(), HANDLE_LONG = 5.6;
const RINGS = 14, ROUND = 21;
/** Loose bristles at the end of the brush, side by side. */
export const LOOSE = 9;
const LOOSE_STEPS = 5, LOOSE_ROUND = 4;
const RING_RADIUS = 4.3;

/** How thick the brush is, from the handle (0) to the tip (1). */
export const thickness = (t: number): number => t < 0.38 ? 0.95 + 0.95 * rise(0, 0.38, t) : 1.9 * (1 - ((t - 0.38) / 0.62) ** 1.7);

/**
 * Lays the bristles out: `splay` 0 (gathered to a point) to 1 (fanned out), and `bend`, how far the tip leans to the left. Points are
 * written into `out`, the body's rings first and then each loose bristle's.
 */
export function layBristles(out: Float32Array, splay: number, bend: number): void {
	const spine = (t: number) => {
		const s = 1 - t, z = s * s * ROOT.z + 2 * s * t * 0.9 + t * t * TIP_Z;
		return { x: s * s * ROOT.x + bend * t * t, y: s * s * ROOT.y + 2 * s * t * 0.7 + t * t * 0.1, z: z - Math.abs(bend) * 0.16 * t * t };
	};
	let at = 0;
	const put = (x: number, y: number, z: number) => { out[at++] = x; out[at++] = Math.max(0.03, y); out[at++] = z; };
	for (let ringAt = 0; ringAt < RINGS; ringAt++) {
		const t = ringAt / (RINGS - 1), c = spine(t * 0.97), wide = Math.max(0.03, thickness(t) * (1 + splay * 0.35 * rise(0.2, 0.7, t))), tall = wide * (0.95 - 0.42 * rise(0, 0.6, t));
		for (let i = 0; i < ROUND; i++) {
			// Every third point stands out a little, so the light finds single bristles in it.
			const angle = (i / ROUND) * Math.PI * 2, groove = i % 3 === 0 ? 1.06 : 0.94;
			put(c.x + Math.cos(angle) * wide * groove, c.y + Math.sin(angle) * tall * groove, c.z);
		}
	}
	for (let bristle = 0; bristle < LOOSE; bristle++) {
		const side = (bristle / (LOOSE - 1)) * 2 - 1, uneven = noise(bristle / LOOSE, 0, LOOSE, 1, 7) - 0.5;
		const from = spine(0.55), to = { x: spine(1).x + side * (0.05 + 2.3 * splay), z: spine(1).z + 0.1 - splay * (1.3 * side * side + uneven * 1.3) };
		for (let step = 0; step < LOOSE_STEPS; step++) {
			const t = step / (LOOSE_STEPS - 1), thin = 0.03 + 0.3 * (1 - t), startX = from.x + side * thickness(0.55) * 0.86;
			const x = startX + (to.x - startX) * t + bend * 0.12 * Math.sin(t * Math.PI), y = 0.45 + (0.09 - 0.45) * t, z = from.z + (to.z - from.z) * t;
			for (let i = 0; i < LOOSE_ROUND; i++) { const angle = (i / LOOSE_ROUND) * Math.PI * 2; put(x + Math.cos(angle) * thin, y + Math.sin(angle) * thin, z); }
		}
	}
}
export const BRISTLE_POINTS = RINGS * ROUND + LOOSE * LOOSE_STEPS * LOOSE_ROUND;

function bristleFaces(): number[] {
	const faces: number[] = [];
	const tube = (first: number, rings: number, round: number) => {
		for (let r = 0; r < rings - 1; r++) for (let i = 0; i < round; i++) {
			const a = first + r * round + i, b = first + r * round + ((i + 1) % round);
			faces.push(a, b, a + round, b, b + round, a + round);
		}
	};
	tube(0, RINGS, ROUND);
	for (let bristle = 0; bristle < LOOSE; bristle++) tube(RINGS * ROUND + bristle * LOOSE_STEPS * LOOSE_ROUND, LOOSE_STEPS, LOOSE_ROUND);
	return faces;
}

/** Some bristles hold less ink than their neighbours, which is what makes them show as bristles. */
function bristleShades(): Float32Array {
	const shades = new Float32Array(BRISTLE_POINTS * 3).fill(1);
	for (let ringAt = 0; ringAt < RINGS; ringAt++) for (let i = 0; i < ROUND; i++) shades.fill(i % 3 === 0 ? 1.9 : 0.8 + 0.3 * noise(i / ROUND, 0, 7, 1, 4), (ringAt * ROUND + i) * 3, (ringAt * ROUND + i + 1) * 3);
	return shades;
}

/** The handle, turned on a lathe from its lacquered foot to its red cap: how far along, how thick, what colour. */
const BAMBOO = 0xd2a55c, JOINT = 0x8a5f2b, LACQUER = 0x2a1512, GOLD = 0xe3c06d, RED = 0xb8281a;
const TURNED: readonly (readonly [along: number, radius: number, colour: number])[] = [
	[-0.3, 0.8, LACQUER], [0, 1.02, LACQUER], [0.7, 0.9, LACQUER], [0.7, 0.94, GOLD], [0.95, 0.94, GOLD], [0.95, 0.72, BAMBOO], [2.35, 0.68, BAMBOO],
	[2.35, 0.8, JOINT], [2.52, 0.8, JOINT], [2.52, 0.68, BAMBOO], [3.95, 0.66, BAMBOO], [3.95, 0.78, JOINT], [4.12, 0.78, JOINT], [4.12, 0.66, BAMBOO], [4.9, 0.66, BAMBOO], [4.9, 0.78, RED], [HANDLE_LONG - 0.12, 0.72, RED], [HANDLE_LONG, 0, RED],
];
function handleShape(): THREE.BufferGeometry {
	const round = 14, shape = new THREE.LatheGeometry(TURNED.map(([along, radius]) => new THREE.Vector2(radius, along)), round), colours: number[] = [];
	for (let i = 0; i <= round; i++) for (const [, , colour] of TURNED) colours.push(...screen(colour).toArray());
	shape.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
	return shape;
}

/** A blot of ink: a circle whose edge has crept further along some fibres than others. */
function blotShape(seed: number): THREE.BufferGeometry {
	const shape = new THREE.CircleGeometry(1, 40), at = shape.getAttribute("position");
	for (let i = 1; i < at.count; i++) { const u = ((i - 1) % 40) / 40, r = 0.86 + 0.18 * noise(u, 0, 6, 1, seed) + 0.12 * noise(u, 0, 20, 1, seed + 1); at.setXY(i, at.getX(i) * r, at.getY(i) * r); }
	return shape.rotateX(-Math.PI / 2);
}

/** Harder than this is a real stop, and throws ink off the brush. */
const HARD_BRAKING = -3.2, DROPS_LAST = 2.6;
const DROPS = [[0.3, 5.0, 0.3], [-0.9, 5.4, 0.2], [1.2, 5.7, 0.24], [-0.2, 6.2, 0.17], [1.9, 5.0, 0.13], [-1.9, 6.0, 0.14], [0.8, 6.6, 0.12]] as const;

export function createBrush(): PuckModel {
	const group = new THREE.Group();
	group.visible = false;
	const things: { dispose: () => void }[] = [];
	const own = <T extends { dispose: () => void }>(thing: T): T => { things.push(thing); return thing; };
	/** Something flat on the paper, the lowest first. */
	const flat = (shape: THREE.BufferGeometry, material: THREE.Material, order: number) => { const mesh = new THREE.Mesh(shape, material); mesh.position.y = 0.02 + order * 0.004; mesh.renderOrder = order; group.add(mesh); return mesh; };
	const see = (options: THREE.MeshBasicMaterialParameters) => own(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, ...options }));

	// The ring.
	const picture = own(new THREE.DataTexture(new Uint8Array(ring()), RING_PIXELS, RING_PIXELS, THREE.RGBAFormat));
	picture.magFilter = THREE.LinearFilter; picture.minFilter = THREE.LinearMipmapLinearFilter; picture.generateMipmaps = true; picture.needsUpdate = true;
	const size = (RING_RADIUS / RING_AT) * 2, plate = own(new THREE.PlaneGeometry(size, size)).rotateX(-Math.PI / 2);
	// The first row of the picture is its bottom, which rotated flat is at the front.
	const ringColour = see({ map: picture });
	flat(plate, ringColour, 2);

	// The handle's shadow, fading as the handle rises.
	const foot = [ROOT.x - 0.1, ROOT.z + 0.6], end = [ROOT.x + HANDLE.x * HANDLE_LONG * 0.86 - 1.1, ROOT.z + HANDLE.z * HANDLE_LONG * 0.86];
	const shadow = own(new THREE.BufferGeometry());
	shadow.setAttribute("position", new THREE.Float32BufferAttribute([foot[0] + 1, 0, foot[1], foot[0] - 1.5, 0, foot[1], end[0] + 0.5, 0, end[1], end[0] - 0.8, 0, end[1]], 3));
	shadow.setAttribute("color", new THREE.Float32BufferAttribute([0, 0, 0, 0.34, 0, 0, 0, 0.34, 0, 0, 0, 0, 0, 0, 0, 0], 4));
	shadow.setIndex([0, 1, 2, 1, 3, 2]);
	flat(shadow, see({ vertexColors: true }), 3);

	// Ink soaking into the paper under a brush that rests, and drops thrown forward by a hard stop.
	const wetColour = see({ opacity: 0.3 }), blotColour = see({ opacity: 0.85 }), dropColour = see({});
	const blots = [flat(own(blotShape(3)), wetColour, 0), flat(own(blotShape(8)), blotColour, 1)];
	const drop = own(blotShape(12)), drops = DROPS.map(([x, z]) => { const mesh = flat(drop, dropColour, 1); mesh.position.x = x; mesh.position.z = z; return mesh; });

	// The bristles, and the same again a little bigger in the paper's colour behind them, so they stand clear of the ink they paint.
	const points = new Float32Array(BRISTLE_POINTS * 3), bristles = own(new THREE.BufferGeometry()), outline = own(new THREE.BufferGeometry()), faces = bristleFaces();
	bristles.setAttribute("position", new THREE.BufferAttribute(points, 3).setUsage(THREE.DynamicDrawUsage));
	bristles.setAttribute("color", new THREE.BufferAttribute(bristleShades(), 3));
	bristles.setIndex(faces);
	bristles.computeVertexNormals();
	// Only the body: round every loose bristle it would be a ragged edge.
	for (const name of ["position", "normal"]) outline.setAttribute(name, bristles.getAttribute(name));
	outline.setIndex(faces.slice(0, (RINGS - 1) * ROUND * 6));
	const inked = own(new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 34, side: THREE.DoubleSide }));
	const rim = own(new THREE.MeshBasicMaterial({ side: THREE.BackSide }));
	rim.onBeforeCompile = shader => { shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "vec3 transformed = position + normalize(normal) * 0.2;"); };
	const body = new THREE.Mesh(bristles, inked), behind = new THREE.Mesh(outline, rim);
	body.frustumCulled = behind.frustumCulled = false;
	body.renderOrder = 11; behind.renderOrder = 10;
	group.add(behind, body);

	// The handle, with a red cord at its end to hang it by.
	const handle = new THREE.Group(), turned = own(new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 50, specular: screen(0x4a4030) }));
	const cord = new THREE.Mesh(own(new THREE.TorusGeometry(0.62, 0.13, 6, 22)), own(new THREE.MeshLambertMaterial({ color: screen(0xcf2f1d) })));
	const hang = new THREE.Group();
	cord.scale.set(0.62, 1, 1); cord.position.y = 0.55;
	hang.position.y = HANDLE_LONG - 0.05; hang.add(cord);
	handle.add(new THREE.Mesh(own(handleShape()), turned), hang);
	handle.position.copy(ROOT);
	group.add(handle);

	group.add(new THREE.AmbientLight(0xffffff, 1.9));
	const sun = new THREE.DirectionalLight(0xffffff, 2.3);
	sun.position.set(3, 5, -1.5);
	group.add(sun);

	let clock = 0, splay = 0, bend = 0, lean = 0, rest = 0, sinceStop = DROPS_LAST, dark: boolean | null = null;
	const up = new THREE.Vector3(0, 1, 0), way = new THREE.Vector3(), sway = new THREE.Vector3();
	let laid = NaN;
	const pose = () => {
		// Laid out afresh only once they have moved enough to see, which on a straight road at an even speed is hardly ever.
		if (!(Math.abs(splay * 2 + bend * 3 - laid) < 0.02)) {
			laid = splay * 2 + bend * 3;
			layBristles(points, splay, bend);
			bristles.getAttribute("position").needsUpdate = true;
			bristles.computeVertexNormals();
		}
		handle.quaternion.setFromUnitVectors(up, way.copy(HANDLE).add(sway).normalize());
		hang.rotation.set(-lean * 0.5, 0, bend * 0.35 + Math.sin(clock * 1.7) * 0.07);
	};
	const update = (dt: number, speedMs: number, motion: Motion): void => {
		clock += dt;
		if (dark !== brushInk.dark) {
			dark = brushInk.dark;
			const now = COLOURS[dark ? "night" : "day"];
			inked.color.copy(now.ink); inked.specular.copy(now.shine); rim.color.copy(now.rim); ringColour.color.copy(now.red);
			for (const colour of [wetColour, blotColour, dropColour]) colour.color.copy(now.ink);
		}
		const still = speedMs <= 0.5, soon = (rate: number) => 1 - Math.exp(-dt * rate);
		splay += ((still ? 0.02 : 0.08 + 0.8 * rise(2, 32, speedMs)) - splay) * soon(3);
		// Into the bend: to the right is -X.
		bend += (-Math.max(-1.5, Math.min(1.5, motion.turn * 0.045)) - bend) * soon(5);
		lean += (Math.max(-4, Math.min(4, motion.accel)) - lean) * soon(4);
		sway.set(-bend * 0.16 + Math.sin(clock * 0.9) * 0.012, -lean * 0.025 + Math.sin(clock * 1.3) * (still ? 0.014 : 0.006), 0);
		pose();
		rest = still ? Math.min(1, rest + dt / 9) : Math.max(0, rest - dt * 2.5);
		const soaked = Math.sqrt(rest);
		blots.forEach((blot, i) => { blot.visible = rest > 0; blot.position.z = TIP_Z - 0.75; blot.scale.setScalar(Math.max(0.01, soaked * (i ? 1.15 : 1.75))); });
		sinceStop = motion.accel < HARD_BRAKING && !still ? 0 : sinceStop + dt;
		dropColour.opacity = 0.9 * (1 - rise(DROPS_LAST * 0.5, DROPS_LAST, sinceStop));
		drops.forEach((mesh, i) => { mesh.visible = sinceStop < DROPS_LAST; mesh.scale.setScalar(DROPS[i][2] * 1.5); });
	};
	update(0, 0, { accel: 0, turn: 0, onScreen: 0 });
	return { group, update, bounds: new THREE.Box3(new THREE.Vector3(-5, 0, -8), new THREE.Vector3(5, 5.3, 7.2)), dispose: () => things.forEach(thing => thing.dispose()) };
}
