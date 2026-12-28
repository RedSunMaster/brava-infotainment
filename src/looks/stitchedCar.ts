import * as THREE from "three";
import type { Motion, PuckModel } from "../lib/pacmanModel";

/**
 * The Stitched style's car: a fat silver needle lying along the road over a small embroidery hoop, which marks the very spot. The pink thread
 * goes through its eye and down into the last stitch behind. Driving, the needle dips its point under the cloth and draws it out again.
 */
/** The needle, front to back in the scene's units: its point, where the shaft meets the eye, and the end of the eye. */
export const TIP = 8.6, NECK = -1.7, TAIL = -5.4;
const THICK = 0.8, EYE_THICK = 0.42, EYE_HALF = 1.32, HEIGHT = 1.75, OUTLINE = 0.24;
const NAVY = [0.13, 0.1, 0.24] as const, PINK = [0.97, 0.13, 0.52] as const, HOOP = [1, 0.74, 0.16] as const, CLOTH = [0.2, 0.22, 0.52] as const, TACK = [0.62, 0.68, 0.95] as const;
const HOOP_WIDE = 2.95;
type Rgb = readonly [number, number, number];

/** How often the needle goes in and out a second. */
export const stitchesASecond = (speedMs: number): number => speedMs <= 0.5 ? 0 : Math.min(2.4, 0.7 + speedMs * 0.055);
/** Where the needle is in a stitch, `down` 0 (drawn out) to 1 (point under the cloth): its lean in radians, and how far forward it is pushed. */
export const needleAt = (down: number) => ({ lean: -0.03 + 0.3 * down, forward: 0.9 * down - 0.2, height: HEIGHT - 0.25 * down });

/** Silver has no colour of its own but what it reflects: a bright strip of sky on its left, a sharp dark horizon beside it, and light again from the side. `left` is which way the surface faces across the needle, 1 to -1. */
const SHEEN = [[-1, 0.34], [-0.85, 0.62], [-0.55, 0.8], [-0.34, 0.4], [-0.12, 0.34], [0.08, 0.82], [0.25, 1], [0.5, 1], [0.72, 0.72], [1, 0.42]] as const;
function silver(_up: number, left: number): Rgb {
	const i = Math.max(1, SHEEN.findIndex(([at]) => left <= at + 1e-6)), [a, from] = SHEEN[i - 1], [b, to] = SHEEN[i], light = from + ((to - from) * Math.min(1, Math.max(0, (left - a) / (b - a))));
	return [light * 0.93, light * 0.97, Math.min(1, light * 1.07)];
}
/** Paints a shape by which way it faces, light from above and the left. */
function paint(shape: THREE.BufferGeometry, colour: (up: number, left: number) => Rgb): THREE.BufferGeometry {
	const normal = shape.getAttribute("normal"), colours = new Float32Array(normal.count * 3);
	for (let i = 0; i < normal.count; i++) colours.set(colour(normal.getX(i) * 0.42 + normal.getY(i) * 0.88 - normal.getZ(i) * 0.2, Math.max(-1, Math.min(1, normal.getX(i)))), i * 3);
	shape.setAttribute("color", new THREE.BufferAttribute(colours, 3));
	return shape;
}
const lit = ([r, g, b]: Rgb, dark = 0.5) => (up: number): Rgb => { const by = dark + (1.06 - dark) * Math.max(0, Math.min(1, up * 0.75 + 0.35)); return [Math.min(1, r * by), Math.min(1, g * by), Math.min(1, b * by)]; };
/** The same shape a little fatter, for the outline round it. */
function fatter(shape: THREE.BufferGeometry, by: number): THREE.BufferGeometry {
	const fat = shape.clone(), at = fat.getAttribute("position"), normal = fat.getAttribute("normal");
	for (let i = 0; i < at.count; i++) at.setXYZ(i, at.getX(i) + normal.getX(i) * by, at.getY(i) + normal.getY(i) * by, at.getZ(i) + normal.getZ(i) * by);
	return fat;
}
/** Shapes with colours of their own as a single one, which takes a single turn to draw. */
function together(shapes: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
	const loose = shapes.map(shape => shape.index ? shape.toNonIndexed() : shape), all = new THREE.BufferGeometry();
	for (const name of ["position", "color"]) all.setAttribute(name, new THREE.Float32BufferAttribute(loose.flatMap(shape => [...shape.getAttribute(name).array]), 3));
	for (const shape of [...loose, ...shapes]) shape.dispose();
	return all;
}
const colourOf = ([r, g, b]: Rgb) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

const ROUND = 8, LONG = 22, THREAD = 0.36;
/** The thread from the ground behind, over the end of the eye, down through it, and out to a short loose end, and the outline round it. Both move with the needle. */
class ThreadShape {
	private readonly points = Array.from({ length: 6 }, () => new THREE.Vector3());
	private readonly curve = new THREE.CatmullRomCurve3(this.points, false, "centripetal");
	private readonly at = Array.from({ length: LONG + 1 }, () => new THREE.Vector3());
	private readonly along = new THREE.Vector3();
	private readonly side = new THREE.Vector3();
	private readonly over = new THREE.Vector3();
	readonly strand = this.tube(up => lit(PINK, 0.62)(up));
	readonly line = this.tube(() => NAVY);

	private tube(colour: (up: number) => Rgb): THREE.BufferGeometry {
		const index: number[] = [], colours: number[] = [], shape = new THREE.BufferGeometry();
		for (let i = 0; i <= LONG; i++) for (let j = 0; j < ROUND; j++) {
			colours.push(...colour(Math.sin((j / ROUND) * 2 * Math.PI)));
			if (i < LONG) { const a = i * ROUND + j, b = i * ROUND + ((j + 1) % ROUND); index.push(a, b, a + ROUND, b, b + ROUND, a + ROUND); }
		}
		shape.setAttribute("position", new THREE.BufferAttribute(new Float32Array((LONG + 1) * ROUND * 3), 3));
		shape.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
		shape.setIndex(index);
		return shape;
	}
	/** `eye` is the middle of the needle's eye. */
	place(eye: THREE.Vector3): void {
		const [ground, rise, top, through, under, end] = this.points, strand = this.strand.getAttribute("position"), line = this.line.getAttribute("position");
		ground.set(0, -0.2, -7);
		rise.set(0.15, eye.y * 0.62, -6.75 + (eye.z + 4) * 0.3);
		top.set(0.1, eye.y + 1.05, eye.z - 1.6);
		through.set(-0.1, eye.y + 0.1, eye.z + 0.1);
		under.set(-1, Math.max(0.5, eye.y - 0.9), eye.z);
		end.set(-1.7, 0.35, eye.z - 1.1);
		for (let i = 0; i <= LONG; i++) this.curve.getPoint(i / LONG, this.at[i]);
		for (let i = 0; i <= LONG; i++) {
			const p = this.at[i];
			this.along.subVectors(this.at[Math.min(LONG, i + 1)], this.at[Math.max(0, i - 1)]).normalize();
			this.side.set(this.along.z, 0, -this.along.x);
			if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0);
			this.side.normalize();
			this.over.crossVectors(this.along, this.side);
			for (let j = 0; j < ROUND; j++) for (const [shape, wide] of [[strand, THREAD], [line, THREAD + OUTLINE * 0.75]] as const) {
				// Closed at the loose end.
				const a = (j / ROUND) * 2 * Math.PI, r = i === LONG ? 0 : wide, x = Math.cos(a) * r, y = Math.sin(a) * r;
				shape.setXYZ(i * ROUND + j, p.x + this.side.x * x + this.over.x * y, p.y + this.side.y * x + this.over.y * y, p.z + this.side.z * x + this.over.z * y);
			}
		}
		strand.needsUpdate = line.needsUpdate = true;
	}
}

export function createNeedle(): PuckModel {
	const group = new THREE.Group(), needle = new THREE.Group(), made: { dispose: () => void }[] = [];
	const keep = <T extends { dispose: () => void }>(thing: T): T => { made.push(thing); return thing; };
	const painted = keep(new THREE.MeshBasicMaterial({ vertexColors: true }));
	const edge = keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })), dark = keep(new THREE.MeshBasicMaterial({ color: colourOf(NAVY), side: THREE.DoubleSide }));
	const shade = keep(new THREE.MeshBasicMaterial({ color: colourOf([0.08, 0.04, 0.14]), transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }));
	const add = (to: THREE.Group, shape: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => { const mesh = new THREE.Mesh(keep(shape), material); mesh.frustumCulled = false; to.add(mesh); return mesh; };

	// The cloth itself, unseen: it hides the point while that is under it.
	const under = add(group, new THREE.PlaneGeometry(30, 30).rotateX(-Math.PI / 2), keep(new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide })));
	under.position.y = -0.2;
	under.renderOrder = -2;

	// The hoop: a round wooden rim with cloth stretched in it, sewn round once, and a dark line about it all.
	const disc = (wide: number, y: number, colour: Rgb) => paint(new THREE.CircleGeometry(wide, 40).rotateX(-Math.PI / 2).translate(0, y, 0), () => colour);
	const tacks = Array.from({ length: 14 }, (_, i) => paint(new THREE.PlaneGeometry(0.62, 0.24).rotateX(-Math.PI / 2).translate(0, 0.26, 2.2).rotateY((i / 14) * 2 * Math.PI), () => TACK));
	const rim = paint(new THREE.TorusGeometry(HOOP_WIDE, 0.5, 10, 40).rotateX(Math.PI / 2), lit(HOOP, 0.5)).translate(0, 0.3, 0);
	add(group, together([disc(HOOP_WIDE + 0.72, 0, NAVY), disc(HOOP_WIDE, 0.13, CLOTH), ...tacks, rim]), keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
	const fallen = add(group, new THREE.CircleGeometry(HOOP_WIDE + 0.9, 32).rotateX(-Math.PI / 2), shade);
	fallen.position.set(-0.5, -0.02, -0.5);

	// The needle: a tapering shaft and the long loop of its eye.
	const shaft = [[0.05, NECK - 0.5], [THICK * 0.8, NECK - 0.35], [THICK, NECK + 0.5], [THICK, 2], [THICK * 0.82, 4.4], [THICK * 0.48, 6.5], [0.06, TIP]];
	const body = new THREE.LatheGeometry(shaft.map(([r, z]) => new THREE.Vector2(r, z)), 36).rotateX(Math.PI / 2);
	const middle = (NECK + TAIL) / 2, reach = (NECK - TAIL) / 2;
	const loop = new THREE.CatmullRomCurve3(Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * 2 * Math.PI; return new THREE.Vector3(Math.sin(a) * (EYE_HALF - EYE_THICK * 0.5), 0, middle + Math.cos(a) * (reach - EYE_THICK * 0.5)); }), true);
	const eye = new THREE.TubeGeometry(loop, 40, EYE_THICK, 18, true);
	const sheath = new THREE.LatheGeometry([[0.01, NECK - 0.7], ...shaft.map(([r, z]) => [r + OUTLINE, z]), [0.01, TIP + 0.55]].map(([r, z]) => new THREE.Vector2(r, z)), 20).rotateX(Math.PI / 2);
	add(needle, together([sheath, fatter(eye, OUTLINE)].map(shape => paint(shape, () => NAVY))), edge);
	add(needle, together([paint(body, silver), paint(eye, silver)]), painted);
	// A glint that runs along it now and then.
	const glint = add(needle, new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2), keep(new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })));
	group.add(needle);
	// The hole it makes where it goes through the cloth.
	const hole = add(group, new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), dark);
	hole.position.y = 0.01;
	const side = [[-0.7, TAIL], [-1.5, TAIL + 1.2], [-0.9, NECK], [-0.9, 2], [-0.6, 6], [0, TIP]];
	const cast = add(group, new THREE.ShapeGeometry(new THREE.Shape([...side, ...side.slice(0, -1).reverse().map(([x, z]) => [-x, z])].map(([x, z]) => new THREE.Vector2(x, z)))).rotateX(Math.PI / 2), shade);

	const threaded = new ThreadShape();
	add(group, threaded.line, edge);
	add(group, threaded.strand, painted);

	let phase = 0, sewing = 0, clock = 0, nod = 0;
	const eyeAt = new THREE.Vector3();
	const update = (dt: number, speedMs: number, motion: Motion): void => {
		clock += dt;
		const rate = stitchesASecond(speedMs);
		phase = (phase + dt * rate) % 1;
		// It eases in and out of sewing as the car sets off and stops, and dips its nose a little when braking.
		sewing += ((rate > 0 ? 1 : 0) - sewing) * Math.min(1, dt * 4);
		nod += (Math.max(-0.07, Math.min(0.09, -motion.accel * 0.018)) - nod) * Math.min(1, dt * 4);
		const { lean, forward, height } = needleAt(sewing * (0.5 - 0.5 * Math.cos(phase * 2 * Math.PI)));
		needle.rotation.x = lean + nod + (1 - sewing) * 0.025 * Math.sin(clock * 1.6);
		needle.position.set(0, height, forward);
		needle.updateMatrix();
		const { x: lie } = needle.rotation, until = lie > 0 ? height / Math.sin(lie) : TIP;
		hole.visible = until < TIP - 0.4;
		hole.position.z = forward + until * Math.cos(lie);
		hole.scale.set(THICK * 1.15 * Math.min(1, (TIP - until) / 2.5), 1, 1.5);
		eyeAt.set(0, 0, middle).applyMatrix4(needle.matrix);
		threaded.place(eyeAt);
		cast.position.set(-0.9, 0.02, forward - 0.7);
		const run = (clock % 4.2) / 0.9, z = NECK + 0.8 + run * (TIP - NECK - 2.6);
		glint.visible = run < 1;
		glint.position.set(0.25, THICK + 0.02 - Math.max(0, z - 2) * 0.1, z);
		glint.scale.set(0.22, 1, 0.9 * Math.sin(Math.min(1, run) * Math.PI) + 0.01);
	};
	update(0, 0, { accel: 0, turn: 0, onScreen: 0 });
	group.visible = false;
	return {
		group, update,
		// The point at its furthest, and the thread at its highest. The unseen cloth is wider, which does not matter.
		bounds: new THREE.Box3(new THREE.Vector3(-4.8, -0.5, -7.7), new THREE.Vector3(4.2, 4.8, 10)),
		dispose: () => { for (const thing of made) thing.dispose(); },
	};
}
