import * as THREE from "three";
import type { Motion, PuckModel } from "../lib/pacmanModel";

/**
 * The deep sea's car: a small yellow research submarine that floats just above the floor. The screw turns with the speed, the fins and
 * the rudder steer in bends, bubbles stay behind in the water, and a lamp throws a cone of warm light on the ground in front.
 * It is about 35 pixels across on the screen, so everything on it is big and plain.
 */
/** Raw screen colours, as in pacmanModel.ts. */
const screen = (hex: number): THREE.Color => new THREE.Color().setRGB(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, THREE.LinearSRGBColorSpace);
const towards = (from: number, to: number, dt: number, perSecond: number): number => from + (to - from) * Math.min(1, dt * perSecond);
const within = (value: number, most: number): number => Math.max(-most, Math.min(most, value));

/** Where the light begins and ends in front of the car, and how far to each side it reaches at the end. */
export const BEAM = { from: 2.6, to: 21, half: 9, bend: 0.16 };
const FLOATS_AT = 2.5;
/** The drawing below is made a little smaller than it is shown. */
const SIZE = 1.16;
const SCREW_Z = -4.05;
/** Nothing is drawn further back than this. */
export const WAKE_TO = -11;

// ── Bubbles ───────────────────────────────────────────────────────────────────
export interface Bubble { x: number; y: number; z: number; r: number; age: number; life: number; rise: number }
const MOST_BUBBLES = 22;
/** The bubbles stay where they are in the water while the submarine moves on, so in a bend they curve away behind it. */
export class Bubbles {
	readonly all: Bubble[] = [];
	private due = 0;
	constructor(private readonly random: () => number = Math.random) {}

	step(dt: number, speedMs: number, turn: number): void {
		const moving = speedMs > 0.5, back = moving ? 2 + Math.min(speedMs, 30) * 0.13 : 0, angle = (turn * dt * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
		for (const b of this.all) {
			b.age += dt;
			b.y += b.rise * dt;
			const z = b.z - back * dt;
			[b.x, b.z] = [b.x * cos + z * sin, z * cos - b.x * sin];
		}
		for (let i = this.all.length - 1; i >= 0; i--) if (this.all[i].age > this.all[i].life || this.all[i].z < WAKE_TO + 0.8) this.all.splice(i, 1);
		this.due = Math.min(2, this.due + dt * (moving ? 7 + Math.min(speedMs, 30) * 0.2 : 1.1));
		for (; this.due >= 1; this.due--) if (this.all.length < MOST_BUBBLES) this.all.push(this.born(moving));
	}
	private born(moving: boolean): Bubble {
		const some = (most: number) => (this.random() - 0.5) * 2 * most;
		// Under way they come off the screw. Parked, one gets out by the hatch now and then.
		return moving ? { x: some(0.7), y: FLOATS_AT + some(0.7), z: SCREW_Z * SIZE - 0.4, r: 0.3 + this.random() * 0.34, age: 0, life: 1.5 + this.random() * 0.9, rise: 0.5 }
			: { x: some(0.4), y: FLOATS_AT + 3, z: -0.6 + some(0.5), r: 0.22 + this.random() * 0.24, age: 0, life: 1.9, rise: 1.3 };
	}
}

/** Bubbles as points that always face you: a thin bright skin and a glint, whatever way the map is seen. */
function bubblePoints() {
	const geometry = new THREE.BufferGeometry();
	const place = new THREE.BufferAttribute(new Float32Array(MOST_BUBBLES * 3), 3), look = new THREE.BufferAttribute(new Float32Array(MOST_BUBBLES * 2), 2);
	geometry.setAttribute("position", place);
	geometry.setAttribute("look", look);
	const material = new THREE.ShaderMaterial({
		uniforms: { canvas: { value: new THREE.Vector2(1, 1) } }, transparent: true, depthWrite: false,
		// The size is measured from the picture itself: the car's canvas is cut out of the map's view, so there is no camera to work it out from.
		vertexShader: `attribute vec2 look; uniform vec2 canvas; varying float shown; varying float skin;
			vec2 at(vec3 p) { vec4 c = projectionMatrix * modelViewMatrix * vec4(p, 1.0); return c.xy / c.w * canvas; }
			void main() {
				shown = look.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
				vec2 here = at(position);
				gl_PointSize = max(length(at(position + vec3(look.x, 0.0, 0.0)) - here), length(at(position + vec3(0.0, 0.0, look.x)) - here)) + 1.0;
				// A dark skin is only clutter on a bubble a few pixels wide.
				skin = smoothstep(6.0, 14.0, gl_PointSize);
			}`,
		fragmentShader: `varying float shown; varying float skin;
			void main() {
				vec2 p = gl_PointCoord * 2.0 - 1.0; float d = length(p);
				float inside = max(1.0 - smoothstep(0.76, 0.84, d), 1.0 - skin), glint = 1.0 - smoothstep(0.12, 0.3, length(p + vec2(0.32, 0.36)));
				vec3 colour = mix(vec3(0.02, 0.24, 0.33), mix(vec3(0.45, 0.88, 0.96), vec3(1.0), glint), inside);
				gl_FragColor = vec4(colour, (1.0 - smoothstep(0.86, 1.0, d)) * shown * mix(0.85, 0.8 + 0.2 * glint, inside));
			}`,
	});
	const points = new THREE.Points(geometry, material), size = new THREE.Vector2();
	points.frustumCulled = false;
	points.onBeforeRender = renderer => { renderer.getDrawingBufferSize(size); material.uniforms.canvas.value.copy(size); };
	const show = (all: readonly Bubble[]): void => {
		all.forEach((b, i) => {
			const t = b.age / b.life;
			place.setXYZ(i, b.x, b.y, b.z);
			look.setXY(i, b.r * (0.6 + 0.6 * t), Math.min(1, t * 8) * Math.min(1, (1 - t) * 2.2));
		});
		geometry.setDrawRange(0, all.length);
		place.needsUpdate = look.needsUpdate = true;
	};
	return { points, geometry, material, show };
}

/** A flat shape on the ground whose colour is worked out for each pixel from where it is (`at.x` to the side, `at.y` forward). */
function onGround(width: number, from: number, to: number, y: number, colourAt: string, more: THREE.ShaderMaterialParameters) {
	const geometry = new THREE.PlaneGeometry(width, to - from).rotateX(-Math.PI / 2).translate(0, y, (from + to) / 2);
	const material = new THREE.ShaderMaterial({
		transparent: true, depthWrite: false, side: THREE.DoubleSide, ...more,
		vertexShader: "varying vec2 at; void main() { at = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
		fragmentShader: `varying vec2 at; void main() { ${colourAt} }`,
	});
	return new THREE.Mesh(geometry, material);
}

export function createSubmarine(): PuckModel {
	const group = new THREE.Group(), boat = new THREE.Group();
	const paint = (hex: number, more: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color: screen(hex), ...more });
	const YELLOW = paint(0xffc61a), DEEP_YELLOW = paint(0xf09a0a), DARK = paint(0x24414d), PALE = paint(0xf3f7f2), LAMP = new THREE.MeshBasicMaterial({ color: screen(0xfff3c4) }), INSIDE = paint(0x0d4a5c), PILOT = paint(0xff6b4a);
	const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
		const mesh = new THREE.Mesh(geometry, material);
		mesh.position.set(x, y, z);
		parent.add(mesh);
		return mesh;
	};

	// The hull is turned round the line from back to front.
	const turned = (points: [number, number][]) => new THREE.LatheGeometry(points.map(([r, z]) => new THREE.Vector2(r, z)), 28).rotateX(Math.PI / 2);
	add(boat, turned([[0.35, -3.7], [0.75, -3.3], [1.25, -2.5], [1.62, -1.5], [1.78, -0.4], [1.78, 0.5], [1.66, 1.3]]), YELLOW);
	YELLOW.side = THREE.DoubleSide;
	add(boat, turned([[1.33, -2.42], [1.7, -1.42], [1.54, -1.75]]), PALE);
	// The bubble in front, with someone in it. It is bigger than the hull and looks up a little, so it shows from behind as well.
	const cabin = new THREE.Group();
	cabin.position.set(0, 0.42, 1.15);
	cabin.rotation.x = -0.42;
	boat.add(cabin);
	add(cabin, new THREE.TorusGeometry(1.78, 0.2, 10, 36), DEEP_YELLOW);
	add(cabin, new THREE.CircleGeometry(1.72, 28), INSIDE, 0, 0, -0.02);
	add(cabin, new THREE.SphereGeometry(0.68, 16, 12), PILOT, 0, 0.2, 0.55);
	const glass = new THREE.MeshLambertMaterial({ color: screen(0x58dcff), emissive: screen(0x0c5a78), transparent: true, opacity: 0.62, depthWrite: false });
	add(cabin, new THREE.SphereGeometry(1.76, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), glass).renderOrder = 4;
	const shine = new THREE.MeshBasicMaterial({ color: screen(0xffffff), transparent: true, opacity: 0.92, depthWrite: false });
	const glint = add(cabin, new THREE.SphereGeometry(0.34, 12, 8), shine, 0.7, 1.38, 0.85);
	glint.scale.set(1.4, 0.45, 0.9);
	glint.renderOrder = 5;
	// The hatch.
	add(boat, new THREE.CylinderGeometry(0.72, 0.92, 1, 20), DEEP_YELLOW, 0, 1.95, -1);
	add(boat, new THREE.CylinderGeometry(0.5, 0.5, 0.2, 20), DARK, 0, 2.5, -1);
	// Pods on both sides with a lamp at the front of each.
	for (const side of [-1, 1]) {
		add(boat, new THREE.CapsuleGeometry(0.45, 1.7, 6, 14).rotateX(Math.PI / 2), DEEP_YELLOW, side * 1.95, -0.75, 0.3);
		add(boat, new THREE.SphereGeometry(0.36, 14, 10), LAMP, side * 1.95, -0.7, 1.5);
	}
	// Fins: flat, swept back, each turning about where it meets the hull.
	const outline = new THREE.Shape([[0, 0.85], [1.5, -0.1], [1.5, -0.75], [0, -0.7]].map(([x, y]) => new THREE.Vector2(x, y)));
	const finShape = () => new THREE.ExtrudeGeometry(outline, { depth: 0.2, bevelEnabled: false }).translate(0, 0, -0.1).rotateX(Math.PI / 2);
	const fins = [-1, 1].map(side => {
		const fin = add(boat, finShape(), DEEP_YELLOW, side * 1.05, 0.1, -2.35);
		if (side < 0) fin.rotation.z = Math.PI;
		return fin;
	});
	const rudder = add(boat, finShape().rotateZ(Math.PI / 2), DEEP_YELLOW, 0, 0.75, -2.7);
	// The screw, in a ring that keeps it off the coral.
	const screw = new THREE.Group();
	screw.position.z = SCREW_Z;
	boat.add(screw);
	add(screw, new THREE.SphereGeometry(0.38, 14, 10), DARK);
	for (let i = 0; i < 3; i++) {
		const arm = new THREE.Group();
		arm.rotation.z = (i / 3) * Math.PI * 2;
		const blade = add(arm, new THREE.BoxGeometry(0.62, 1.15, 0.12), PALE, 0, 0.75, 0);
		blade.rotation.y = 0.6;
		screw.add(arm);
	}
	add(boat, new THREE.TorusGeometry(1.5, 0.15, 8, 30), DARK, 0, 0, SCREW_Z);
	boat.scale.setScalar(SIZE);
	boat.position.y = FLOATS_AT;
	group.add(boat);

	// Its shadow, which also holds it apart from a bright road, and the lamp's light. The light is mostly added to what is there (a
	// canvas pixel with more colour than cover does that), so the road, the route and the sand all show through it, brighter.
	const shadow = onGround(9, -5.4, 4.6, 0.03, "float d = length(vec2(at.x / 3.6, (at.y + 0.5) / 5.0)); gl_FragColor = vec4(0.0, 0.05, 0.08, 0.62 * (1.0 - smoothstep(0.35, 1.0, d)));", {});
	const { from, to, half, bend } = BEAM;
	const beam = onGround(half * 2, from, to, 0.05, `
		float d = (at.y - ${from.toFixed(2)}) / ${(to - from).toFixed(2)};
		float side = abs(at.x) / (2.2 + d * ${(half - 2.2).toFixed(2)});
		float light = (1.0 - smoothstep(0.35, 1.0, side)) * smoothstep(0.0, 0.08, d) * pow(1.0 - d, 1.15);
		gl_FragColor = vec4(vec3(1.0, 0.78, 0.4) * light * 0.72, light * 0.3);`,
		{ blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
	shadow.renderOrder = -2;
	beam.renderOrder = -1;
	const bubbles = new Bubbles(), drawn = bubblePoints();
	drawn.points.renderOrder = 6;
	group.add(shadow, beam, drawn.points);

	const sky = new THREE.HemisphereLight(screen(0xffffff), screen(0x2d6a78), 2.3), sun = new THREE.DirectionalLight(screen(0xfff6e0), 1.7);
	sun.position.set(2, 5, 1);
	group.add(sky, sun);
	group.visible = false;

	let time = 0, steer = 0, nose = 0;
	return {
		group,
		bounds: new THREE.Box3(new THREE.Vector3(-9, 0, WAKE_TO), new THREE.Vector3(9, 6.2, to)),
		update: (dt: number, speedMs: number, { accel, turn }: Motion) => {
			time += dt;
			const speed = Math.min(Math.max(speedMs, 0), 30), moving = speedMs > 0.5;
			// 1 is a sharp corner. More than 0 is to the right, which is the model's -X.
			steer = towards(steer, within(turn / 30, 1), dt, 5);
			nose = towards(nose, moving ? within(accel / 4, 1) : 0, dt, 3);
			screw.rotation.z += dt * (moving ? 5 + speed * 0.5 : 0.9);
			boat.position.y = FLOATS_AT + Math.sin(time * 1.7) * (moving ? 0.1 : 0.26);
			boat.rotation.set(-nose * 0.14 + Math.sin(time * 1.1) * 0.02, -steer * 0.16, steer * 0.3 + Math.sin(time * 1.25) * (moving ? 0.02 : 0.05));
			rudder.rotation.y = steer * 0.6;
			fins[0].rotation.x = -steer * 0.5;
			fins[1].rotation.x = -steer * 0.5;
			// The light looks into the bend.
			beam.rotation.y = -steer * bend;
			bubbles.step(dt, speedMs, turn);
			drawn.show(bubbles.all);
		},
		dispose: () => {
			group.traverse(child => {
				if (!(child instanceof THREE.Mesh || child instanceof THREE.Points)) return;
				child.geometry.dispose();
				(child.material as THREE.Material).dispose();
			});
			sky.dispose(); sun.dispose();
		},
	};
}
