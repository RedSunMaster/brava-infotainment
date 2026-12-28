/**
 * The play rug's car: a die-cast toy that has been driven into a lot of skirting boards. Everything on the body is one set of flat
 * triangles with their own colours, so the whole car is drawn in six goes: the body, four wheels and the shadow.
 */
import * as THREE from "three";
import type { Motion, PuckModel } from "../lib/pacmanModel";
import { dice, rgb } from "./rugArt";

type Point = readonly [x: number, y: number, z: number];
const PAINT = "#ffc414", PAINT_LOW = "#f2ab05", STRIPE = "#fffaf0", GLASS = "#263a52", GLINT = "#6f93b5", METAL = "#b4bcc6", SHINY = "#e6ebf0", PRIMER = "#a5681d", BLACK = "#24252b", TREAD = "#4a4c55", LAMP = "#fff6d2", TAIL = "#d92b2b", NUMBER = "#23406e";

const add = (a: Point, b: Point, much = 1): Point => [a[0] + b[0] * much, a[1] + b[1] * much, a[2] + b[2] * much];
const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function facing(a: Point, b: Point, c: Point): Point {
	const u = add(b, a, -1), v = add(c, a, -1), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const, long = Math.hypot(...n) || 1;
	return [n[0] / long, n[1] / long, n[2] / long];
}

/** Four corners of a face, looked at from outside: front left, front right, back right, back left (or top for front, on an upright one). */
export type Quad = readonly [Point, Point, Point, Point];
/** Triangles with a colour each, all turned to face away from `inside`. */
export class Tin {
	readonly corners: number[] = [];
	readonly colours: number[] = [];
	constructor(private readonly inside: Point) { /* Only the middle. */ }
	private outward(q: Quad): Point {
		const n = facing(q[0], q[1], q[2]), middle = between(q[0], q[2], 0.5), out = add(middle, this.inside, -1);
		return n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0 ? [-n[0], -n[1], -n[2]] : n;
	}
	triangle(a: Point, b: Point, c: Point, colour: string, out?: Point): void {
		const n = facing(a, b, c), to = out ?? add(between(a, between(b, c, 0.5), 0.66), this.inside, -1);
		const flip = n[0] * to[0] + n[1] * to[1] + n[2] * to[2] < 0, shade = rgb(colour).map(part => part / 255);
		for (const p of flip ? [a, c, b] : [a, b, c]) { this.corners.push(...p); this.colours.push(...shade); }
	}
	quad(q: Quad, colour: string): void { this.triangle(q[0], q[1], q[2], colour); this.triangle(q[0], q[2], q[3], colour); }
	/** A flat shape printed on a face. Its points run 0 to 1 across the face and 0 to 1 down it. */
	decal(q: Quad, shape: readonly (readonly [number, number])[], colour: string, lift = 0.02): void {
		const out = this.outward(q), at = ([u, v]: readonly [number, number]) => add(between(between(q[0], q[1], u), between(q[3], q[2], u), v), out, lift);
		for (let i = 1; i < shape.length - 1; i++) this.triangle(at(shape[0]), at(shape[i]), at(shape[i + 1]), colour, out);
	}
	/** A spot where the paint has come off: bare metal with a rim of primer. */
	chip(q: Quad, u: number, v: number, size: number, roll: () => number): void {
		const wide = Math.hypot(...add(q[1], q[0], -1)) || 1, deep = Math.hypot(...add(q[3], q[0], -1)) || 1, turn = roll() * 6;
		const spots = Array.from({ length: 7 }, (_, i) => [Math.cos(turn + (i / 7) * 2 * Math.PI) * (0.6 + roll() * 0.6), Math.sin(turn + (i / 7) * 2 * Math.PI) * (0.6 + roll() * 0.6)] as const);
		const shape = (much: number) => spots.map(([x, y]) => [Math.max(0, Math.min(1, u + (x * size * much) / wide)), Math.max(0, Math.min(1, v + (y * size * much) / deep))] as const);
		this.decal(q, shape(1.3), PRIMER, 0.025);
		this.decal(q, shape(1), roll() > 0.4 ? METAL : SHINY, 0.035);
	}
	box([x, y, z]: Point, [w, h, d]: Point, colour: string): void {
		const p = (sx: number, sy: number, sz: number): Point => [x + (sx * w) / 2, y + (sy * h) / 2, z + (sz * d) / 2], own = new Tin([x, y, z]);
		for (const s of [-1, 1]) {
			own.quad([p(s, 1, 1), p(s, 1, -1), p(s, -1, -1), p(s, -1, 1)], colour);
			own.quad([p(-1, s, 1), p(1, s, 1), p(1, s, -1), p(-1, s, -1)], colour);
			own.quad([p(-1, 1, s), p(1, 1, s), p(1, -1, s), p(-1, -1, s)], colour);
		}
		this.corners.push(...own.corners); this.colours.push(...own.colours);
	}
	geometry(): THREE.BufferGeometry {
		const made = new THREE.BufferGeometry();
		made.setAttribute("position", new THREE.Float32BufferAttribute(this.corners, 3));
		made.setAttribute("color", new THREE.Float32BufferAttribute(this.colours, 3));
		made.computeVertexNormals();
		return made;
	}
}

const circle = (u: number, v: number, ru: number, rv: number, sides = 14) => Array.from({ length: sides }, (_, i) => [u + Math.cos((i / sides) * 2 * Math.PI) * ru, v + Math.sin((i / sides) * 2 * Math.PI) * rv] as const);

/** The body from the back bumper to the front: how far along, half its width, and the height of its shoulders. */
const HULL = [[-3.95, 1.85, 1.75], [-3.6, 2.2, 2.2], [-2.4, 2.35, 2.32], [-0.4, 2.3, 2.3], [1.4, 2.35, 2.2], [2.9, 2.25, 1.95], [3.65, 2.05, 1.7], [4, 1.65, 1.35]] as const;
const FLOOR = 0.62;
/** Round the car at one place along it, from the sill up over the shoulder to the flat top. */
const rib = ([z, w, top]: (typeof HULL)[number], side: number): Point[] => [[side * w * 0.88, FLOOR, z], [side * w, FLOOR + 0.42, z], [side * w, top - 0.42, z], [side * w * 0.8, top, z]];
/** The cabin: its foot, and its roof. */
const FOOT = { back: -2.75, front: 1.55, half: 1.88, y: 2.24 }, ROOF = { back: -1.75, front: 0.25, half: 1.42, y: 3.55 };

function body(): THREE.BufferGeometry {
	const tin = new Tin([0, 1.4, 0]), roll = dice(21), tops: Quad[] = [], sides: Quad[] = [], shoulders: Quad[] = [];
	for (let i = 0; i < HULL.length - 1; i++) {
		const [l0, l1, r0, r1] = [rib(HULL[i], 1), rib(HULL[i + 1], 1), rib(HULL[i], -1), rib(HULL[i + 1], -1)];
		// The front of the car is +Z and its left +X.
		tops.push([l1[3], r1[3], r0[3], l0[3]]);
		for (const [a, b] of [[l0, l1], [r0, r1]]) {
			tin.quad([b[1], a[1], a[0], b[0]], PAINT_LOW);
			sides.push([b[2], a[2], a[1], b[1]]);
			shoulders.push([b[3], a[3], a[2], b[2]]);
		}
	}
	for (const q of [...tops, ...sides, ...shoulders]) tin.quad(q, PAINT);
	const end = (at: (typeof HULL)[number]): Quad => { const l = rib(at, 1), r = rib(at, -1); tin.quad([l[2], r[2], r[1], l[1]], PAINT); tin.quad([l[3], r[3], r[2], l[2]], PAINT); tin.quad([l[1], r[1], r[0], l[0]], PAINT_LOW); return [l[3], r[3], r[1], l[1]]; };
	const back = end(HULL[0]), nose = end(HULL[HULL.length - 1]);

	const corner = (x: number, at: "back" | "front", up: typeof FOOT): Point => [x * up.half, up.y, up[at]];
	const [lbf, rbf, lff, rff] = [corner(1, "back", FOOT), corner(-1, "back", FOOT), corner(1, "front", FOOT), corner(-1, "front", FOOT)];
	const [lbr, rbr, lfr, rfr] = [corner(1, "back", ROOF), corner(-1, "back", ROOF), corner(1, "front", ROOF), corner(-1, "front", ROOF)];
	const roof: Quad = [lfr, rfr, rbr, lbr], screen: Quad = [lfr, rfr, rff, lff], rear: Quad = [lbr, rbr, rbf, lbf], left: Quad = [lfr, lbr, lbf, lff], right: Quad = [rfr, rbr, rbf, rff];
	for (const q of [roof, screen, rear, left, right]) tin.quad(q, PAINT);
	const pane = (q: Quad, u0: number, u1: number, v0 = 0.14, v1 = 0.84, slant = 0) => tin.decal(q, [[u0 + slant, v0], [u1 - slant, v0], [u1, v1], [u0, v1]], GLASS);
	pane(screen, 0.09, 0.91); pane(rear, 0.11, 0.89);
	for (const q of [left, right]) { pane(q, 0.1, 0.5); pane(q, 0.56, 0.9); }
	// The light of the window on the glass.
	tin.decal(rear, [[0.2, 0.2], [0.34, 0.2], [0.26, 0.78], [0.12, 0.78]], GLINT, 0.03);
	tin.decal(screen, [[0.62, 0.2], [0.8, 0.2], [0.72, 0.78], [0.54, 0.78]], GLINT, 0.03);

	// One broad stripe from nose to tail, and a number on the roof, the right way up from behind.
	const band = (q: Quad, u = 0.27) => tin.decal(q, [[u, 0], [1 - u, 0], [1 - u, 1], [u, 1]], STRIPE, 0.012);
	tops.forEach(q => band(q)); band(roof, 0.24); band(nose, 0.3);
	tin.decal(roof, circle(0.5, 0.5, 0.36, 0.44, 18), NUMBER, 0.02);
	tin.decal(roof, circle(0.5, 0.5, 0.31, 0.38, 18), STRIPE, 0.03);
	tin.decal(roof, [[0.37, 0.24], [0.63, 0.24], [0.63, 0.36], [0.37, 0.36]], NUMBER, 0.04);
	tin.decal(roof, [[0.52, 0.3], [0.63, 0.3], [0.52, 0.78], [0.41, 0.78]], NUMBER, 0.041);

	// The lights, a plate, the metal base with its bumpers, and black holes for the wheels to turn in.
	for (const u of [0.13, 0.87]) { tin.decal(back, circle(u, 0.5, 0.09, 0.26, 10), TAIL, 0.03); tin.decal(nose, circle(u, 0.42, 0.12, 0.3, 12), METAL, 0.03); tin.decal(nose, circle(u, 0.42, 0.09, 0.23, 12), LAMP, 0.04); }
	tin.decal(back, [[0.34, 0.5], [0.66, 0.5], [0.66, 0.92], [0.34, 0.92]], STRIPE, 0.03);
	tin.box([0, 0.55, 0], [3.3, 0.34, 7.5], BLACK);
	tin.box([0, 0.78, 4], [3.5, 0.36, 0.42], METAL); tin.box([0, 0.86, -4], [3.9, 0.38, 0.42], METAL);
	for (const side of [-1, 1]) for (const z of AXLES) {
		const x = side * 2.37, arch = Array.from({ length: 11 }, (_, i): Point => { const a = (i / 10) * Math.PI; return [x, 0.72 + Math.sin(a) * 1.16, z + Math.cos(a) * 1.16]; });
		for (let i = 1; i < arch.length - 1; i++) tin.triangle(arch[0], arch[i], arch[i + 1], BLACK, [side, 0, 0]);
	}

	// Years of crashes: mostly along the edges, where paint goes first.
	const knocks: readonly (readonly [Quad, number, number, number])[] = [
		[tops[0], 0.08, 0.5, 0.3], [tops[1], 0.95, 0.75, 0.34], [tops[1], 0.18, 0.7, 0.13], [tops[4], 0.97, 0.3, 0.3], [tops[5], 0.06, 0.2, 0.36], [tops[5], 0.2, 0.52, 0.12], [tops[6], 0.86, 0.35, 0.3], [tops[6], 0.4, 0.2, 0.16],
		[roof, 0.02, 0.92, 0.3], [roof, 0.97, 0.12, 0.26], [roof, 0.1, 0.2, 0.1], [roof, 0.88, 0.94, 0.16], [rear, 0.02, 0.45, 0.17], [rear, 0.97, 0.9, 0.24],
		[back, 0.34, 0.12, 0.2], [back, 0.99, 0.2, 0.28], [back, 0.7, 0.34, 0.11], ...shoulders.map((q, i) => [q, 0.2 + roll() * 0.6, roll(), i % 3 ? 0.13 : 0.3] as const), ...sides.map((q, i) => [q, roll(), 0.2 + roll() * 0.6, i % 4 ? 0.1 : 0.24] as const),
	];
	for (const [q, u, v, size] of knocks) tin.chip(q, u, v, size, roll);
	return tin.geometry();
}

const AXLES = [-2.35, 2.3] as const;
const WHEEL = 1.02;
/** A black plastic wheel. Every other block of its tread is lighter, so it can be seen to turn from behind and above. */
function wheel(): THREE.BufferGeometry {
	const tin = new Tin([0, 0, 0]), sides = 12, half = 0.5;
	const rim = (i: number, r: number, x: number): Point => { const a = (i / sides) * 2 * Math.PI; return [x, Math.sin(a) * r, Math.cos(a) * r]; };
	for (let i = 0; i < sides; i++) {
		tin.quad([rim(i, WHEEL, half), rim(i + 1, WHEEL, half), rim(i + 1, WHEEL, -half), rim(i, WHEEL, -half)], i % 2 ? TREAD : BLACK);
		for (const x of [-half, half]) {
			tin.triangle([x, 0, 0], rim(i, WHEEL, x), rim(i + 1, WHEEL, x), BLACK);
			const out = x * 1.04;
			tin.triangle([out, 0, 0], rim(i, 0.62, out), rim(i + 1, 0.62, out), i % 3 ? SHINY : TREAD);
		}
	}
	return tin.geometry();
}
/** The soft dark patch on the pile under the car: solid in the middle, nothing at the edge. */
function shade(): THREE.BufferGeometry {
	const at: number[] = [], colours: number[] = [], sides = 28, ring = (i: number, w: number, d: number) => { const a = (i / sides) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a); return [Math.sign(c) * Math.abs(c) ** 0.55 * w, 0.03, Math.sign(s) * Math.abs(s) ** 0.55 * d]; };
	const put = (p: number[], alpha: number) => { at.push(...p); colours.push(0.02, 0.05, 0.04, alpha); };
	for (let i = 0; i < sides; i++) {
		const [a, b, c, d] = [ring(i, 2.3, 3.9), ring(i + 1, 2.3, 3.9), ring(i, 3.5, 5), ring(i + 1, 3.5, 5)];
		for (const p of [[0, 0.03, 0], a, b]) put(p, 0.55);
		put(a, 0.55); put(c, 0); put(b, 0.55); put(b, 0.55); put(c, 0); put(d, 0);
	}
	const made = new THREE.BufferGeometry();
	made.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
	made.setAttribute("color", new THREE.Float32BufferAttribute(colours, 4));
	return made;
}

/** With the bedroom light off the toy is dimmer too. The style says when. */
let dark = false;
export const setBedroomDark = (now: boolean): void => { dark = now; };

/** How a toy car sits and moves, apart from the wheels: in the scene's units and radians. */
export interface Pose { lift: number; roll: number; pitch: number }
const LEAN = 0.17, KNOCK_EVERY = 7;
const within = (value: number, most: number) => Math.max(-most, Math.min(most, value));
/** `way` is how far it has rolled, so the bumps come from the pile and not from the clock. `still` is seconds since it was parked. */
export function poseOf(way: number, speedMs: number, { accel, turn }: Pick<Motion, "accel" | "turn">, still: number): Pose {
	if (speedMs <= 0.5) {
		// Now and then somebody bumps the rug.
		const since = still % KNOCK_EVERY, shake = still > KNOCK_EVERY ? Math.exp(-since * 4) : 0;
		return { lift: Math.abs(Math.sin(since * 11)) * 0.16 * shake, roll: Math.sin(since * 15) * 0.05 * shake, pitch: 0 };
	}
	const much = Math.min(1, speedMs / 8);
	return {
		lift: (0.05 + 0.05 * Math.sin(way * 1.7)) * much,
		// It has no springs, but a toy pushed round a corner tips outwards.
		roll: -within(turn / 35, 1) * LEAN * much + (Math.sin(way * 1.13) + Math.sin(way * 0.71)) * 0.014 * much,
		pitch: within(-accel / 4, 1) * 0.07 + Math.sin(way * 0.93) * 0.012 * much,
	};
}
/** How fast the wheels turn, in radians a second: with the speed, but never so fast that they seem to stand still or go backwards. */
export const spinOf = (speedMs: number): number => speedMs <= 0.5 ? 0 : 2 + 6 * Math.min(1, speedMs / 30);

export function createToyCar(): PuckModel {
	const paint = new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 40, specular: 0x3a3a34 });
	const soft = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
	const shell = body(), tyre = wheel(), patch = shade();
	const group = new THREE.Group(), toy = new THREE.Group(), car = new THREE.Group();
	// Short and fat, as toy cars are.
	toy.scale.set(1.24, 1.2, 1.1);
	car.add(new THREE.Mesh(shell, paint));
	const wheels = AXLES.flatMap(z => [-1, 1].map(side => { const one = new THREE.Mesh(tyre, paint); one.position.set(side * 2.12, WHEEL, z); toy.add(one); return one; }));
	const ground = new THREE.Mesh(patch, soft);
	ground.renderOrder = -1;
	// Lit from above and a little behind, the way it is looked at.
	const ambient = new THREE.AmbientLight(0xffffff, 1), sun = new THREE.DirectionalLight(0xfff6e6, 1);
	sun.position.set(2.5, 6, -3.2);
	toy.add(ground, car);
	group.add(toy, ambient, sun);
	group.visible = false;

	let way = 0, still = 0, lit: boolean | null = null;
	return {
		group,
		update: (dt, speedMs, motion) => {
			if (lit !== dark) { lit = dark; ambient.intensity = dark ? 1.1 : 1.6; sun.intensity = dark ? 1.15 : 2.1; }
			const spin = spinOf(speedMs);
			still = spin ? 0 : still + dt;
			way += spin * dt;
			const { lift, roll, pitch } = poseOf(way, speedMs, motion, still);
			car.position.y = lift; car.rotation.set(pitch, 0, roll);
			for (const one of wheels) one.rotation.x = way;
		},
		dispose: () => { for (const it of [shell, tyre, patch, paint, soft]) it.dispose(); },
	};
}
