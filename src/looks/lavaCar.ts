import * as THREE from "three";
import type { Motion, PuckModel } from "../lib/pacmanModel";
import { chance } from "./lavaPictures";

/**
 * The lava style's car: a buggy hewn from rock, with a steel roll cage, chunky stone wheels and a stone driver. Embers drift up from
 * under it, parked or not, and its exhausts spit flames when it speeds up. Everything that does not move is one mesh.
 */
const screen = (hex: number): THREE.Color => new THREE.Color().setRGB(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, THREE.LinearSRGBColorSpace);

const STONE = 0xd8c3a4, ROUGH = 0xa08d78, PALE = 0xeadcc4, SLATE = 0x6f6a70, STEEL = 0xc4ccd6, IRON = 0x34343c, TYRE = 0x4a4548, HOT = 0xff8a1e, HOTTER = 0xffd75e;
type Point = readonly [x: number, y: number, z: number];

/** Many small shapes as one, each with its own colour, and a little different from face to face so it looks chipped. */
class Pieces {
	private corners: number[] = [];
	private colours: number[] = [];
	private faces = 0;
	add(shape: THREE.BufferGeometry, colour: number, chipped = 0): this {
		const flat = shape.index ? shape.toNonIndexed() : shape, from = flat.getAttribute("position"), c = screen(colour);
		for (let i = 0; i < from.count; i++) {
			const shade = 1 + (chance(this.faces + Math.floor(i / 3), 1, 17) - 0.5) * 2 * chipped;
			this.corners.push(from.getX(i), from.getY(i), from.getZ(i));
			this.colours.push(c.r * shade, c.g * shade, c.b * shade);
		}
		this.faces += from.count / 3;
		if (flat !== shape) flat.dispose();
		shape.dispose();
		return this;
	}
	box([w, h, d]: Point, [x, y, z]: Point, colour: number, chipped = 0, tilt = 0): this { return this.add(new THREE.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, z), colour, chipped); }
	rock(size: number, [x, y, z]: Point, colour: number, [w, h, d]: Point = [1, 1, 1], turn = 0): this { return this.add(new THREE.DodecahedronGeometry(size).rotateY(turn).rotateX(turn * 0.7).scale(w, h, d).translate(x, y, z), colour, 0.1); }
	tube(a: Point, b: Point, thick: number, colour: number): this {
		const from = new THREE.Vector3(...a), way = new THREE.Vector3(...b).sub(from), length = way.length();
		const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
		return this.add(new THREE.CylinderGeometry(thick, thick, length, 6).translate(0, length / 2, 0).applyQuaternion(turn).translate(...a), colour);
	}
	/** A body lofted through slices from back to front: [z, half its width at the bottom, half its width at the top, bottom, top]. */
	hull(slices: readonly (readonly [number, number, number, number, number])[], colour: number): this {
		const at: number[] = [], ring = ([z, low, high, bottom, top]: readonly [number, number, number, number, number]): Point[] =>
			[[-low, bottom, z], [-Math.max(low, high) - 0.12, (bottom + top) / 2, z], [-high, top, z], [high, top, z], [Math.max(low, high) + 0.12, (bottom + top) / 2, z], [low, bottom, z]];
		const rings = slices.map(ring), last = rings.length - 1;
		for (let s = 0; s < last; s++) for (let i = 0; i < 6; i++) {
			const a = rings[s][i], b = rings[s][(i + 1) % 6], c = rings[s + 1][(i + 1) % 6], d = rings[s + 1][i];
			at.push(...a, ...d, ...b, ...b, ...d, ...c);
		}
		for (let i = 1; i < 5; i++) { at.push(...rings[0][0], ...rings[0][i], ...rings[0][i + 1]); at.push(...rings[last][0], ...rings[last][i + 1], ...rings[last][i]); }
		return this.add(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(at, 3)), colour, 0.09);
	}
	done(): THREE.BufferGeometry {
		const shape = new THREE.BufferGeometry();
		shape.setAttribute("position", new THREE.Float32BufferAttribute(this.corners, 3));
		shape.setAttribute("color", new THREE.Float32BufferAttribute(this.colours, 3));
		shape.computeVertexNormals();
		return shape;
	}
}

const AXLES = { front: 2.55, back: -2.45 }, TRACK = 2.3, FRONT_R = 1.3, BACK_R = 1.5;
/** Where the flames come out, and which way: back and a little up. */
const EXHAUST: Point = [0.62, 2.55, -4.0], EXHAUST_TILT = 0.45;

function bodyShape(): THREE.BufferGeometry {
	const pieces = new Pieces()
		// The rock itself: a long nose, a seat cut into it, and the engine behind.
		.hull([[1.0, 1.35, 1.25, 0.85, 2.55], [2.3, 1.15, 0.95, 0.9, 2.3], [3.5, 0.8, 0.6, 1.05, 1.85], [3.95, 0.45, 0.35, 1.2, 1.55]], STONE)
		.hull([[-1.4, 1.4, 1.35, 0.85, 1.95], [1.0, 1.4, 1.35, 0.85, 1.95]], STONE)
		.hull([[-3.4, 0.95, 0.85, 1.1, 2.2], [-1.4, 1.35, 1.2, 0.85, 2.6]], SLATE)
		.box([2.1, 0.1, 2.2], [0, 1.98, -0.2], IRON)
		// Boulders for mudguards, and a few on the nose.
		.rock(0.5, [0, 2.45, 1.75], PALE, [1.5, 0.55, 1.5], 0.4);
	for (const side of [-1, 1]) {
		pieces.rock(1, [side * 2.0, 2.62, AXLES.front - 0.25], ROUGH, [0.62, 0.34, 0.95], side * 0.3).rock(1, [side * 2.0, 3.0, AXLES.back + 0.3], ROUGH, [0.68, 0.36, 1.05], side * 0.5)
			.tube([side * 1.0, 1.3, AXLES.front], [side * TRACK, FRONT_R, AXLES.front], 0.2, IRON).tube([side * 1.0, 1.4, AXLES.back], [side * TRACK, BACK_R, AXLES.back], 0.22, IRON)
			// The cage.
			.tube([side * 1.3, 1.9, -1.4], [side * 1.12, 4.5, -1.15], 0.17, STEEL).tube([side * 1.3, 2.4, 1.15], [side * 1.05, 4.4, 0.35], 0.17, STEEL)
			.tube([side * 1.12, 4.5, -1.15], [side * 1.05, 4.4, 0.35], 0.17, STEEL).tube([side * 1.12, 4.5, -1.15], [side * 0.95, 2.3, -3.1], 0.15, STEEL)
			.tube([side * 1.45, 1.25, -1.2], [side * 1.45, 1.25, 1.2], 0.18, STEEL)
			.tube([side * EXHAUST[0], 1.75, -2.9], [side * EXHAUST[0], EXHAUST[1], EXHAUST[2]], 0.27, IRON)
			.box([0.5, 0.36, 0.1], [side * 0.95, 1.55, -3.47], 0x5c1512);
	}
	pieces.tube([-1.12, 4.5, -1.15], [1.12, 4.5, -1.15], 0.17, STEEL).tube([-1.05, 4.4, 0.35], [1.05, 4.4, 0.35], 0.17, STEEL).tube([-1.12, 4.5, -1.15], [1.05, 4.4, 0.35], 0.11, STEEL)
		.tube([-1.0, 1.15, 4.1], [1.0, 1.15, 4.1], 0.16, STEEL).tube([-0.7, 1.15, 4.1], [-0.5, 1.9, 3.75], 0.12, STEEL).tube([0.7, 1.15, 4.1], [0.5, 1.9, 3.75], 0.12, STEEL)
		// The driver.
		.rock(0.62, [0, 2.3, -0.45], SLATE, [1.15, 0.9, 0.8]).rock(0.66, [0, 3.35, -0.35], PALE, [1, 0.95, 1], 0.5);
	return pieces.done();
}
/** What glows on it whatever the light: cracks in the rock, the engine's grille, lamps, the driver's eyes. */
function glowShape(): THREE.BufferGeometry {
	const pieces = new Pieces();
	for (const [a, b] of [[[0.15, 2.46, 1.15], [0.5, 2.36, 1.9]], [[0.5, 2.36, 1.9], [0.12, 2.2, 2.55]], [[0.12, 2.2, 2.55], [0.3, 1.93, 3.3]], [[-0.8, 2.42, 1.4], [-0.45, 2.27, 2.35]], [[-0.45, 2.27, 2.35], [-0.35, 1.97, 3.2]]] as [Point, Point][]) pieces.tube(a, b, 0.09, HOT);
	for (const z of [-1.8, -2.25, -2.7]) pieces.box([1.3, 0.12, 0.2], [0, 2.62 - (-1.4 - z) * 0.2, z], HOT, 0, -0.2);
	for (const side of [-1, 1]) pieces.box([0.34, 0.34, 0.14], [side * 0.62, 4.68, 0.42], HOTTER).box([0.36, 0.3, 0.12], [side * 0.62, 1.6, 3.72], HOTTER).box([0.16, 0.16, 0.1], [side * 0.22, 3.42, 0.28], HOT)
		.add(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 6).rotateX(-Math.PI / 2 + EXHAUST_TILT).translate(side * EXHAUST[0], EXHAUST[1] + 0.01, EXHAUST[2] - 0.02), HOT);
	return pieces.done();
}
const LUGS = 9;
/** A stone wheel standing up, its axle along X: blocks of tread all round, so it can be seen to turn. */
function wheelShape(radius: number, wide: number): THREE.BufferGeometry {
	const pieces = new Pieces().add(new THREE.CylinderGeometry(radius * 0.88, radius * 0.88, wide * 0.86, LUGS * 2).rotateZ(Math.PI / 2), 0x2c292c);
	for (let i = 0; i < LUGS; i++) pieces.add(new THREE.BoxGeometry(wide, radius * 0.3, radius * 0.4).translate(0, radius * 0.85, 0).rotateX((i / LUGS) * Math.PI * 2), i % 3 ? TYRE : 0x6b6468, 0.12);
	pieces.add(new THREE.CylinderGeometry(radius * 0.5, radius * 0.5, wide * 1.04, 6).rotateZ(Math.PI / 2), STEEL).add(new THREE.CylinderGeometry(radius * 0.24, radius * 0.24, wide * 1.12, 6).rotateZ(Math.PI / 2), HOT);
	return pieces.done();
}
/** A round pool of light on the ground, clear at its edge. */
function poolShape(): THREE.BufferGeometry {
	// Three rings of points: the middle, half way, and the edge.
	const shape = new THREE.RingGeometry(0, 1, 28, 2).rotateX(-Math.PI / 2), c = screen(0xff6a10), colours: number[] = [];
	for (const strength of [1, 0.7, 0]) for (let i = 0; i <= 28; i++) colours.push(c.r, c.g, c.b, strength);
	return shape.setAttribute("color", new THREE.Float32BufferAttribute(colours, 4));
}

/** How hard the exhausts burn, 0 to 1, for how hard the car is speeding up: nothing for a steady speed, all of it for a brisk start. */
export const flameFor = (accel: number, speedMs: number): number => speedMs <= 0.5 ? 0 : Math.min(1, Math.max(0, (accel - 0.35) / 1.65));
/** How fast the wheels turn, in radians a second. Never so fast that the tread seems to run backwards on a slow screen. */
export const wheelSpin = (speedMs: number): number => speedMs <= 0.5 ? 0 : Math.min(9, 2 + speedMs * 0.35);

const EMBERS = 16;
interface Ember { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number }
/** All of it a little bigger than it is written here, to be as easy to spot as the other cars. */
const SIZE = 1.12;
/** Everything is drawn inside this (before SIZE): flames behind, embers above, the glow all round. */
const ROOM = new THREE.Box3(new THREE.Vector3(-4.8, 0, -7), new THREE.Vector3(4.8, 5.8, 5.8));
export const LAVA_CAR_BOUNDS = new THREE.Box3(ROOM.min.clone().multiplyScalar(SIZE), ROOM.max.clone().multiplyScalar(SIZE));

export function createLavaCar(): PuckModel {
	const stone = new THREE.MeshLambertMaterial({ vertexColors: true }), glow = new THREE.MeshBasicMaterial({ vertexColors: true });
	const poolMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
	const outer = new THREE.MeshBasicMaterial({ color: screen(0xff6a12), transparent: true, opacity: 0.85 }), inner = new THREE.MeshBasicMaterial({ color: screen(0xffe07a) }), brakeMaterial = new THREE.MeshBasicMaterial({ color: screen(0xff2a1a) });
	const emberMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
	const body = bodyShape(), lit = glowShape(), front = wheelShape(FRONT_R, 1.15), back = wheelShape(BACK_R, 1.35), pool = poolShape();
	const flame = new THREE.ConeGeometry(0.5, 2.6, 7).translate(0, 1.3, 0), spark = new THREE.OctahedronGeometry(0.32), brake = new THREE.BoxGeometry(0.54, 0.4, 0.12);

	const group = new THREE.Group(), sprung = new THREE.Group();
	const underglow = new THREE.Mesh(pool, poolMaterial);
	underglow.position.y = 0.04;
	underglow.renderOrder = -1;
	sprung.add(new THREE.Mesh(body, stone), new THREE.Mesh(lit, glow));
	const brakes = [-1, 1].map(side => { const mesh = new THREE.Mesh(brake, brakeMaterial); mesh.position.set(side * 0.95, 1.55, -3.5); mesh.visible = false; sprung.add(mesh); return mesh; });
	const flames = [-1, 1].map(side => {
		const jet = new THREE.Group(), core = new THREE.Mesh(flame, inner);
		core.scale.set(0.55, 0.55, 0.55);
		jet.add(core, new THREE.Mesh(flame, outer));
		jet.position.set(side * EXHAUST[0], EXHAUST[1], EXHAUST[2]);
		jet.rotation.x = -Math.PI / 2 + EXHAUST_TILT;
		jet.visible = false;
		sprung.add(jet);
		return jet;
	});
	const wheels = ([[1, AXLES.front], [-1, AXLES.front], [1, AXLES.back], [-1, AXLES.back]] as const).map(([side, z]) => {
		const isFront = z > 0, wheel = new THREE.Mesh(isFront ? front : back, stone);
		wheel.position.set(side * TRACK, isFront ? FRONT_R : BACK_R, z);
		// Steered first, then rolled about its own axle.
		wheel.rotation.order = "YXZ";
		group.add(wheel);
		return wheel;
	});
	const embers = new THREE.InstancedMesh(spark, emberMaterial, EMBERS);
	embers.frustumCulled = false;
	group.add(underglow, sprung, embers, new THREE.AmbientLight(0xffffff, 2.0));
	const sun = new THREE.DirectionalLight(0xfff0dc, 1.6);
	sun.position.set(-1.2, 3, 1);
	// The lava lights it from below, behind.
	const fire = new THREE.DirectionalLight(0xff7a20, 0.9);
	fire.position.set(1, -0.6, -1.6);
	group.add(sun, fire);
	group.scale.setScalar(SIZE);
	group.visible = false;

	let tick = 0, time = 0, roll = 0, burn = 0, pitch = 0, lean = 0, steer = 0;
	const random = () => chance(tick++, 5, 29);
	const flying: Ember[] = [];
	/** A new ember: rising from under the car while it is slow, thrown back off the wheels at speed. */
	const light = (ember: Partial<Ember>, speedMs: number, hard: boolean): Ember => {
		const side = random() < 0.5 ? -1 : 1, fast = Math.min(1, speedMs / 14);
		ember.age = 0;
		ember.life = speedMs > 0.5 ? 0.55 + random() * 0.6 : 2 + random() * 1.8;
		ember.size = 0.7 + random() * 0.8;
		if (random() < fast || hard) { ember.x = side * (TRACK + (random() - 0.5)); ember.y = 0.35; ember.z = AXLES.back - 0.8; ember.vx = side * random() * 0.8; ember.vy = 2 + random() * 2.2; ember.vz = -(1.5 + fast * 2.2); }
		else { ember.x = side * (1.2 + random() * 2.1); ember.y = 0.2; ember.z = (random() - 0.5) * 7; ember.vx = side * 0.12; ember.vy = 1.1 + random() * 0.7; ember.vz = 0; }
		return ember as Ember;
	};
	for (let i = 0; i < EMBERS; i++) { const ember = light({}, 0, false); ember.age = random() * ember.life; flying.push(ember); }
	const matrix = new THREE.Matrix4(), young = screen(0xffe28a), old = screen(0xff5a12), colour = new THREE.Color();
	for (let i = 0; i < EMBERS; i++) embers.setColorAt(i, young);
	const { min, max } = ROOM;

	const update = (dt: number, speedMs: number, { accel, turn }: Motion) => {
		time += dt;
		const moving = speedMs > 0.5, soon = Math.min(1, dt * 7), hard = moving && accel < -3.2;
		roll = (roll + wheelSpin(speedMs) * dt) % (Math.PI * 2);
		steer += ((moving ? Math.max(-0.42, Math.min(0.42, -turn * 0.014)) : 0) - steer) * soon;
		wheels.forEach((wheel, i) => { wheel.rotation.x = roll * (i > 1 ? FRONT_R / BACK_R : 1); if (i < 2) wheel.rotation.y = steer; });
		// It squats when it speeds up, dives when it brakes, leans out of bends, and shakes on its engine.
		pitch += (Math.max(-0.07, Math.min(0.09, -accel * 0.022)) - pitch) * soon;
		lean += (Math.max(-0.08, Math.min(0.08, turn * 0.0022)) - lean) * soon;
		sprung.rotation.set(pitch, 0, lean);
		sprung.position.y = Math.sin(time * (moving ? 21 : 9)) * (moving ? 0.035 : 0.02);
		burn += (flameFor(accel, speedMs) - burn) * soon;
		flames.forEach((jet, i) => {
			jet.visible = burn > 0.04;
			const flicker = 0.85 + 0.15 * Math.sin(time * 47 + i * 2) + 0.1 * Math.sin(time * 31 + i);
			jet.scale.set(0.55 + burn * 0.5, (0.35 + burn * 0.75) * flicker, 0.55 + burn * 0.5);
		});
		for (const mesh of brakes) mesh.visible = moving && accel < -0.9;
		const breath = 0.5 + 0.5 * Math.sin(time * 2.1);
		poolMaterial.opacity = 0.72 + breath * 0.13 + burn * 0.15;
		underglow.scale.set(4.5 + burn * 0.3, 1, 5.4 + burn * 0.4);
		flying.forEach((ember, i) => {
			ember.age += dt;
			if (ember.age > ember.life) light(ember, speedMs, hard);
			if (ember.vz < 0) ember.vy -= dt * 4.5;
			ember.x += (ember.vx + Math.sin(time * 2.4 + i * 1.7) * 0.25) * dt; ember.y += ember.vy * dt; ember.z += ember.vz * dt;
			const age = ember.age / ember.life, size = ember.size * Math.min(1, age * 6, (1 - age) * 3);
			ember.x = Math.max(min.x + 0.6, Math.min(max.x - 0.6, ember.x)); ember.y = Math.max(0.6, Math.min(max.y - 0.6, ember.y)); ember.z = Math.max(min.z + 0.6, ember.z);
			embers.setMatrixAt(i, matrix.makeScale(size, size * 1.25, size).setPosition(ember.x, ember.y, ember.z));
			embers.setColorAt(i, colour.lerpColors(young, old, age));
		});
		embers.instanceMatrix.needsUpdate = true;
		if (embers.instanceColor) embers.instanceColor.needsUpdate = true;
	};
	return {
		group, update, bounds: LAVA_CAR_BOUNDS,
		dispose: () => {
			for (const shape of [body, lit, front, back, pool, flame, spark, brake]) shape.dispose();
			for (const material of [stone, glow, poolMaterial, outer, inner, brakeMaterial, emberMaterial]) material.dispose();
			embers.dispose();
		},
	};
}
