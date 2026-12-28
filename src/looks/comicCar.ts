/**
 * The comic book's car: a chunky toy of a car in two flat tones with ink round it. It stretches as it speeds up and squashes as it
 * slows down, leaves speed lines, kicks up smoke when it is pushed hard, and shouts (see comicWords.ts).
 */
import * as THREE from "three";
import type { Motion, PuckModel } from "../lib/pacmanModel";
import { BALLOON, balloonAt, drawBalloon, Shouts, type Word } from "./comicWords";

/** Set by the style: at night the car is printed a little darker, so it does not glare. */
export const comicLight = { night: false };

type Vec = readonly [x: number, y: number, z: number];
/** What a surface is: plain, paint with the white stripes, the cabin (glass under a painted roof), a lamp that lights up on braking, or smoke. */
const PLAIN = 0, PAINT = 1, CABIN = 2, LAMP = 3, SMOKE = 4;
interface Part { triangles: Float32Array; normals: Float32Array; colour: Vec; kind: number }
const colour = (hex: number): Vec => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
const YELLOW = colour(0xffd21a), RUBBER = colour(0x3a3444), CHROME = colour(0xe9eef2), RED = colour(0xd8202c), LIGHT = colour(0xfffbe0);

/** A box with round edges, `taper`ed towards its top. The normals are smooth all over, so the ink round it has no gaps. */
function roundBox(size: Vec, at: Vec, round: number, tint: Vec, kind = PLAIN, taper: readonly [x: number, z: number] = [1, 1], cuts = 6): Part {
	const box = new THREE.BoxGeometry(size[0], size[1], size[2], cuts, cuts, cuts).toNonIndexed(), triangles = box.getAttribute("position").array as Float32Array, normals = new Float32Array(triangles.length);
	for (let i = 0; i < triangles.length; i += 3) {
		const p = [0, 1, 2].map(a => triangles[i + a]), core = p.map((v, a) => { const most = size[a] / 2 - round; return Math.max(-most, Math.min(most, v)); });
		const out = p.map((v, a) => v - core[a]), long = Math.hypot(...out) || 1, up = p[1] / size[1] + 0.5;
		[0, 1, 2].forEach(a => {
			const narrow = a === 0 ? 1 + (taper[0] - 1) * up : a === 2 ? 1 + (taper[1] - 1) * up : 1;
			triangles[i + a] = (core[a] + (out[a] / long) * round) * narrow + at[a]; normals[i + a] = out[a] / long;
		});
	}
	box.dispose();
	return { triangles, normals, colour: tint, kind };
}

function geometryOf(parts: readonly Part[]): THREE.BufferGeometry {
	const count = parts.reduce((sum, part) => sum + part.triangles.length, 0), position = new Float32Array(count), normal = new Float32Array(count), color = new Float32Array(count), kind = new Float32Array(count / 3);
	let at = 0;
	for (const part of parts) {
		position.set(part.triangles, at); normal.set(part.normals, at);
		for (let i = 0; i < part.triangles.length; i += 3) { color.set(part.colour, at + i); kind[(at + i) / 3] = part.kind; }
		at += part.triangles.length;
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.BufferAttribute(position, 3)); geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
	geometry.setAttribute("color", new THREE.BufferAttribute(color, 3)); geometry.setAttribute("kind", new THREE.BufferAttribute(kind, 1));
	return geometry;
}

const CABIN_TOP = 4.05;
const body = () => geometryOf([
	roundBox([5.4, 2.2, 8.8], [0, 1.95, 0], 1, YELLOW, PAINT),
	roundBox([4.7, 2.3, 4.6], [0, 3.6, -0.7], 0.75, YELLOW, CABIN, [0.82, 0.74]),
	roundBox([5.7, 0.8, 1], [0, 1.2, 4.2], 0.38, CHROME, PLAIN, [1, 1], 3), roundBox([5.7, 0.8, 1], [0, 1.2, -4.2], 0.38, CHROME, PLAIN, [1, 1], 3),
	...[-1.65, 1.65].flatMap(x => [roundBox([1.3, 1.1, 0.7], [x, 2.4, 4.2], 0.34, LIGHT, PLAIN, [1, 1], 3), roundBox([1.4, 0.9, 0.7], [x, 2.4, -4.25], 0.34, RED, LAMP, [1, 1], 3)]),
]);
const wheel = () => geometryOf([roundBox([1.5, 2.7, 2.7], [0, 0, 0], 0.62, RUBBER, PLAIN, [1, 1], 4)]);
const puff = () => geometryOf([roundBox([2, 2, 2], [0, 0, 0], 0.99, colour(0xffffff), SMOKE, [1, 1], 5)]);
const WHEELS: readonly Vec[] = [[-2.5, 1.3, 2.75], [2.5, 1.3, 2.75], [-2.5, 1.3, -2.75], [2.5, 1.3, -2.75]];

const INK_WIDTH = 0.42;
const VERTEX = `
	attribute vec3 color; attribute float kind; uniform float grow; varying vec3 vNormal, vColour, vAt; varying float vKind;
	void main() {
		vec4 at = vec4(position + normal * grow, 1.0); vec3 n = normal;
		#ifdef USE_INSTANCING
			at = instanceMatrix * vec4(position, 1.0); n = normalize(mat3(instanceMatrix) * normal); at.xyz += n * grow;
		#endif
		vNormal = normalize(mat3(modelMatrix) * n); vColour = color; vAt = position; vKind = kind;
		gl_Position = projectionMatrix * modelViewMatrix * at;
	}`;
const FRAGMENT = `
	uniform vec3 light; uniform float dim, brake, inked; uniform vec3 ink; varying vec3 vNormal, vColour, vAt; varying float vKind;
	void main() {
		if (inked > 0.5) { gl_FragColor = vec4(ink, 1.0); return; }
		vec3 c = vColour; float lit = dot(normalize(vNormal), light);
		bool painted = vKind > 0.5 && vKind < 3.5, glass = vKind > 1.5 && vKind < 2.5 && vAt.y < ${CABIN_TOP};
		if (glass) c = abs(vAt.x + vAt.y * 0.7 - 2.2) < 0.32 ? vec3(1.0) : vec3(0.35, 0.75, 0.95);
		else if (vKind > 0.5 && vKind < 2.5 && abs(abs(vAt.x) - 0.62) < 0.34) c = vec3(1.0);
		// Two flat tones: the shade is warmer and darker, as a second ink printed over the first.
		if (lit < 0.42) c *= glass ? vec3(0.45, 0.55, 0.75) : painted ? vec3(0.93, 0.62, 0.55) : vec3(0.72, 0.74, 0.86);
		if (vKind > 2.5 && vKind < 3.5) c = mix(c, vec3(1.0, 0.35, 0.3), brake);
		if (vKind > 1.5 && vKind < 2.5 && abs(vAt.y - ${CABIN_TOP}) < 0.12) c = ink;
		gl_FragColor = vec4(c * dim, 1.0);
	}`;

/** A round-cornered shape, `wide` and `high` to each side. */
const blob = (wide: number, high: number) => Array.from({ length: 32 }, (_, i) => { const a = (Math.PI * i) / 16, bend = (v: number) => Math.sign(v) * Math.abs(v) ** 0.5; return [bend(Math.cos(a)) * wide, bend(Math.sin(a)) * high] as const; });

/** The strokes behind the car: how far to the side, where they start, and how long they are next to the others. */
const LINES: readonly Vec[] = [[-4.7, 0.5, 0.6], [-3.7, -3.6, 1], [-2.2, -5.9, 0.55], [-0.75, -5.3, 0.9], [0.75, -6.6, 0.6], [2.2, -5.5, 0.8], [3.7, -3.6, 0.85], [4.7, -0.6, 0.7]];
const LONGEST = 14;
/** How long the speed lines are, in the car's units: none at a walk, and as long as they get at about 95 km/h. */
export const speedLines = (speedMs: number): number => speedMs < 2 ? 0 : LONGEST * Math.min(1, 0.25 + ((speedMs - 2) / 24) * 0.75);

/**
 * How stretched (more than 0) or squashed (less) the car is: a spring pulled by the pedals, so it wobbles into its new shape and out of
 * it again. GPS only says once a second how hard the car is speeding up, and without the spring that would show as a jerk.
 */
export class Squash {
	value = 0;
	private going = 0;
	update(dt: number, accel: number): number {
		const pull = Math.max(-0.3, Math.min(0.26, accel * 0.075));
		// In small steps: a slow frame must not make the spring fly apart.
		for (let left = dt; left > 0; left -= 0.012) { const step = Math.min(left, 0.012); this.going += ((pull - this.value) * 170 - this.going * 11) * step; this.value += this.going * step; }
		return this.value;
	}
}

/** Everything the balloon and the strokes can cover, whichever way the car points and however the map is tilted (to 55 degrees: the app goes to 52). */
export function comicBounds(): THREE.Box3 {
	const box = new THREE.Box3(new THREE.Vector3(-5.2, -0.5, -6.6 - LONGEST), new THREE.Vector3(5.2, 6.5, 6));
	for (let pitch = 0; pitch <= 55; pitch += 11) for (let turned = 0; turned < 360; turned += 10) {
		const tilt = (pitch * Math.PI) / 180, { right, up } = screenAxes(turned, tilt), middle = balloonMiddle(turned, tilt);
		for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box.expandByPoint(middle.clone().addScaledVector(right, x * BALLOON.wide).addScaledVector(up, y * BALLOON.high));
	}
	return box;
}
/** Which way the right and the top of the screen are for something standing beside the car and facing the driver. */
export function screenAxes(onScreen: number, pitch: number): { right: THREE.Vector3; up: THREE.Vector3 } {
	const turned = (onScreen * Math.PI) / 180, sin = Math.sin(turned), cos = Math.cos(turned);
	return { right: new THREE.Vector3(-cos, 0, sin), up: new THREE.Vector3(sin * Math.cos(pitch), Math.sin(pitch), cos * Math.cos(pitch)) };
}
/** The balloon's middle, on the ground where the driver sees it at `balloonAt`: held up or down in the air instead, the car's canvas would have to be much bigger. */
function balloonMiddle(onScreen: number, pitch: number): THREE.Vector3 {
	const { right, up } = screenAxes(onScreen, 0), [x, y] = balloonAt(onScreen, pitch);
	return right.multiplyScalar(x).addScaledVector(up, y / Math.cos(pitch));
}

export function createComicCar(): PuckModel {
	const uniforms = { light: { value: new THREE.Vector3() }, dim: { value: 1 }, brake: { value: 0 }, ink: { value: new THREE.Vector3(0.07, 0.05, 0.1) } };
	const paint = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { ...uniforms, grow: { value: 0 }, inked: { value: 0 } } });
	const outline = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { ...uniforms, grow: { value: INK_WIDTH }, inked: { value: 1 } }, side: THREE.BackSide });
	const flat = new THREE.MeshBasicMaterial({ color: 0x120d1a, side: THREE.DoubleSide, depthWrite: false });
	const shade = new THREE.MeshBasicMaterial({ color: 0x120d1a, transparent: true, opacity: 0.38, depthWrite: false });
	const group = new THREE.Group(), car = new THREE.Group(), shapes = [body(), wheel(), puff()] as const;
	const add = (to: THREE.Object3D, geometry: THREE.BufferGeometry, copies = 0) => [outline, paint].map(material => { const mesh = copies ? new THREE.InstancedMesh(geometry, material, copies) : new THREE.Mesh(geometry, material); mesh.frustumCulled = false; to.add(mesh); return mesh; });
	const [shell] = add(car, shapes[0]);
	const wheels = add(car, shapes[1], WHEELS.length) as THREE.InstancedMesh[];
	const PUFFS = 6, smoke = add(group, shapes[2], PUFFS) as THREE.InstancedMesh[];
	group.add(car);

	// The shadow under it, and a stroke of the pen: a sliver, thick near the car and running out, lying on the ground.
	const plate = new THREE.ShapeGeometry(new THREE.Shape(blob(3.4, 5).map(([x, y]) => new THREE.Vector2(x, y)))).rotateX(-Math.PI / 2), shadow = new THREE.Mesh(plate, shade);
	shadow.renderOrder = -2;
	const sliver = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0.5, 0, -0.12, 0.4, 0, -0.5, 0, 0, 0, 0.4, 0, -0.5, -0.4, 0, -0.5, 0, 0, 0, -0.4, 0, -0.5, -0.5, 0, -0.12, -0.4, 0, -0.5, 0.4, 0, -0.5, 0, 0, -1], 3));
	const strokes = new THREE.InstancedMesh(sliver, flat, LINES.length);
	strokes.renderOrder = -1; strokes.frustumCulled = false;
	group.add(shadow, strokes);

	const board = new THREE.PlaneGeometry(2, 2), balloon = new THREE.Group();
	balloon.matrixAutoUpdate = false;
	const words = (typeof OffscreenCanvas === "undefined" ? [] : ["SCREECH!", "WHOOSH!"] as const).map((word: Word) => {
		const picture = new THREE.CanvasTexture(drawBalloon(word));
		const material = new THREE.MeshBasicMaterial({ map: picture, transparent: true, depthTest: false, depthWrite: false }), mesh = new THREE.Mesh(board, material);
		mesh.renderOrder = 5; mesh.frustumCulled = false; mesh.visible = false;
		balloon.add(mesh);
		return { word, mesh, material, picture };
	});
	group.add(balloon);
	group.visible = false;

	// How far the map is tilted, seen from how much shorter the ground looks than what stands on it: the balloon faces the driver.
	let pitch = Math.PI / 4;
	const size = new THREE.Vector2(), clip = new THREE.Vector4();
	let onScreen = 0;
	shell.onBeforeRender = (renderer, _scene, camera) => {
		renderer.getDrawingBufferSize(size);
		const at = clip.set(0, 0, 0, 1).applyMatrix4(camera.projectionMatrix), [x, y, w] = [at.x, at.y, at.w];
		const seen = (along: THREE.Vector3) => { clip.set(along.x, along.y, along.z, 0).applyMatrix4(camera.projectionMatrix); return Math.hypot((clip.x - (x / w) * clip.w) * size.x, (clip.y - (y / w) * clip.w) * size.y); };
		const tilt = Math.atan2(seen(UP), seen(screenAxes(onScreen, 0).up));
		if (Number.isFinite(tilt)) pitch = Math.min(tilt, Math.PI / 3);
	};

	const shouts = new Shouts(), squash = new Squash(), matrix = new THREE.Matrix4(), place = new THREE.Object3D();
	let time = 0, steer = 0, smoking = 0;
	return {
		group, bounds: comicBounds(),
		update: (dt: number, speedMs: number, motion: Motion) => {
			time += dt; onScreen = motion.onScreen;
			const moving = speedMs > 0.5, stretch = squash.update(dt, moving ? motion.accel : 0), { right, up } = screenAxes(onScreen, pitch);
			// As much longer as it is thinner. Parked, the engine ticks over; driving, it bobs along.
			const long = 1 + stretch, thin = 1 / Math.sqrt(long), bob = moving ? Math.sin(time * 15) * 0.012 * Math.min(1, speedMs / 8) : Math.sin(time * 9) * 0.014;
			car.scale.set(thin * (1 - bob), thin * (1 + bob * 2), long);
			car.rotation.x = -Math.min(0, stretch) * 0.35 - Math.max(0, stretch) * 0.3;
			car.position.y = Math.abs(stretch) * 0.6;
			// Light from the top left of the page, whichever way the car is turned.
			uniforms.light.value.set(0, 0.8, 0).addScaledVector(right, -0.5).addScaledVector(up, 0.12).normalize();
			uniforms.dim.value += ((comicLight.night ? 0.78 : 1) - uniforms.dim.value) * Math.min(1, dt * 4);
			uniforms.brake.value = motion.accel < -0.8 ? 1 : 0;
			shadow.position.set(0, 0.02, 0).addScaledVector(right, 0.7);
			steer += (Math.max(-0.5, Math.min(0.5, motion.turn * 0.02)) - steer) * Math.min(1, dt * 8);
			WHEELS.forEach(([x, y, z], i) => { place.position.set(x, y, z); place.rotation.set(0, z > 0 ? -steer : 0, 0); place.scale.setScalar(1); place.updateMatrix(); wheels.forEach(mesh => mesh.setMatrixAt(i, place.matrix)); });
			wheels.forEach(mesh => { mesh.instanceMatrix.needsUpdate = true; });

			const reach = speedLines(speedMs);
			strokes.visible = reach > 0;
			if (reach > 0) {
				LINES.forEach(([x, z, share], i) => { const flick = 0.8 + 0.2 * Math.sin(time * (9 + i * 1.7) + i * 2.1); place.position.set(x, 0.04, z); place.rotation.set(0, 0, 0); place.scale.set(0.5 + 0.35 * share, 1, reach * share * flick); place.updateMatrix(); strokes.setMatrixAt(i, place.matrix); });
				strokes.instanceMatrix.needsUpdate = true;
			}
			// Smoke from the back wheels while it is pushed hard.
			const pushed = moving && (motion.accel < -2.6 || motion.accel > 2.2);
			smoking = Math.max(0, Math.min(1, smoking + (pushed ? dt * 6 : -dt * 2)));
			smoke.forEach(mesh => { mesh.visible = smoking > 0; });
			if (smoking > 0) {
				for (let i = 0; i < PUFFS; i++) { const age = (time * 1.6 + i / PUFFS) % 1, side = i % 2 ? 1 : -1; place.position.set(side * (2.6 + age * 1.6), 0.8 + age * 1.4, -4.4 - age * 4); place.rotation.set(0, 0, 0); place.scale.setScalar(Math.max(0.001, smoking * 1.35 * Math.sin(Math.PI * Math.min(1, age * 1.15 + 0.1)))); place.updateMatrix(); smoke.forEach(mesh => mesh.setMatrixAt(i, place.matrix)); }
				smoke.forEach(mesh => { mesh.instanceMatrix.needsUpdate = true; });
			}

			shouts.update(dt, moving ? motion.accel : 0);
			for (const { word, mesh, material } of words) { mesh.visible = word === shouts.word; material.color.setScalar(uniforms.dim.value); }
			if (shouts.word) {
				const big = shouts.size, cos = Math.cos(shouts.tilt) * big, sin = Math.sin(shouts.tilt) * big;
				const across = right.clone().multiplyScalar(cos * BALLOON.wide).addScaledVector(up, sin * BALLOON.wide), upright = up.clone().multiplyScalar(cos * BALLOON.high).addScaledVector(right, -sin * BALLOON.high);
				balloon.matrix.copy(matrix.makeBasis(across, upright, right.clone().cross(up)).setPosition(balloonMiddle(onScreen, pitch)));
				balloon.matrixWorldNeedsUpdate = true;
			}
		},
		dispose: () => {
			for (const thing of [...shapes, plate, sliver, board, paint, outline, flat, shade, ...wheels, ...smoke, strokes]) thing.dispose();
			for (const { material, picture } of words) { material.dispose(); picture.dispose(); }
		},
	};
}
const UP = new THREE.Vector3(0, 1, 0);
