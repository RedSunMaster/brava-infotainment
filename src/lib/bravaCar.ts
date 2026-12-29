/**
 * The owner's own car on the map: a white Fiat Brava (public/models/brava.glb, made by tools/make-brava-puck.py). It is a real car, so
 * what it does is quiet: its wheels roll and steer, it leans on its springs, it brakes with its lamps, and puts its lights on when the
 * map goes dark. The shading is baked into the model's colours; there are no lights to work out.
 */
import * as THREE from "three";
import type { TimeOfDay } from "./mapStyle";
import type { Motion, PuckModel } from "./pacmanModel";

/** How much bigger it is drawn than the file has it, to be found as easily as the shuttle: a long thin car covers much less of the map. */
const SIZE = 1.25;
const WHEELBASE_M = 2.54;
/**
 * The wheels turn as fast as the road goes by under them. The car is drawn several times life size, so that is much slower than the
 * real ones: once round every 14 metres or so in town, and from 40 km/h the map zooms out as fast as the car speeds up (see
 * lookAheadCamera and puckModelScale), so they get no faster. Radians a metre, and radians a second.
 */
const ROLL = 0.45, FASTEST_ROLL = 4.8;
/** Nor further than this in one frame, however slow the frames are: past half a gap (the five spokes are 1.26 apart) they would seem to turn backwards. */
const LONGEST_STEP = 0.4;
const MOST_STEER = 0.45;

const clamp = (value: number, most: number) => Math.max(-most, Math.min(most, value));

/** How far the wheels have turned after `dt` seconds at a speed. */
export const rollStep = (speedMs: number, dt: number): number => Math.min(LONGEST_STEP, Math.min(FASTEST_ROLL, Math.max(0, speedMs) * ROLL) * dt);
/** The front wheels' angle (radians, more than 0 to the right) for a car turning this many degrees a second at a speed: half as much again as a real car's, to be seen. */
export const steerFor = (turn: number, speedMs: number): number => clamp(1.5 * Math.atan((WHEELBASE_M * turn * Math.PI) / 180 / Math.max(2.5, speedMs)), MOST_STEER);
/** How far the body leans to its left in a bend to the right, and dips its nose when braking, in radians. Two or three times what the real one does. */
export const leanFor = (turn: number, speedMs: number): number => clamp(((speedMs * turn * Math.PI) / 180) * 0.016, 0.07);
export const dipFor = (accel: number): number => clamp(-accel * 0.013, 0.05);

/** A body on its springs. It follows what pulls at it softly and goes a little past it: GPS only says once a second how hard the car is braking. */
export class Spring {
	value = 0;
	private going = 0;
	update(dt: number, pull: number): number {
		// In small steps: a slow frame must not make it fly apart.
		for (let left = dt; left > 0; left -= 0.016) { const step = Math.min(left, 0.016); this.going += ((pull - this.value) * 62 - this.going * 9.5) * step; this.value += this.going * step; }
		return this.value;
	}
}

/** Whether the brake lamps are lit. Between the two limits they stay as they were, so a speed that wavers does not make them flicker. */
export const braking = (was: boolean, speedMs: number, accel: number): boolean => speedMs > 0.5 && accel < (was ? -0.3 : -0.7);

/** Where the map is seen from, in the car's own space, worked out from the only thing the map gives: the matrix that puts the car on the screen. */
export function eyeOf(matrix: THREE.Matrix4, into: THREE.Vector3): THREE.Vector3 {
	const e = matrix.elements;
	return into.set(-e[12], -e[13], -e[15]).applyMatrix3(toEye.set(e[0], e[4], e[8], e[1], e[5], e[9], e[3], e[7], e[11]).invert());
}
const toEye = new THREE.Matrix3();

/** How dark the car is itself, and whether its lamps are on: from dusk to dawn, and in the heavy weather the app counts as dusk. */
const DARKNESS: Record<TimeOfDay, number> = { day: 0, dawn: 0.5, dusk: 0.6, night: 1 };
export const lampsOn = (period: TimeOfDay): boolean => period !== "day";

const VERTEX = `
	attribute vec3 color; attribute float _kind; varying vec3 vNormal, vColour, vAt, vOwn; varying float vKind;
	void main() {
		vec4 at = vec4(position, 1.0); vec3 n = normal;
		#ifdef USE_INSTANCING
			at = instanceMatrix * at; n = mat3(instanceMatrix) * n;
		#endif
		at = modelMatrix * at;
		vNormal = mat3(modelMatrix) * n; vColour = color; vAt = at.xyz; vKind = _kind; vOwn = vec3(abs(position.x), position.yz);
		gl_Position = projectionMatrix * viewMatrix * at;
	}`;
const PAINT = `
	uniform vec3 eye; uniform float dark, lamps, brake, solid; varying vec3 vNormal, vColour, vAt, vOwn; varying float vKind;
	void main() {
		float edge = 1.0 - abs(dot(normalize(vNormal), normalize(eye - vAt)));
		vec3 c = vColour * mix(vec3(1.0), vec3(0.74, 0.77, 0.83), dark);
		// The outline: white paint darkens where it turns away by day, or it would run into the pale map. In the dark it is the black sills and wheels that would be lost, so there the edge is lighter.
		c = mix(c * (1.0 - 0.5 * smoothstep(0.5, 0.95, edge)), c + vec3(0.2, 0.22, 0.27) * smoothstep(0.45, 0.95, edge), dark);
		if (vKind > 2.5) {
			// The high brake lamp, in the middle, has no tail light.
			float tail = vOwn.x > 1.0 ? lamps : 0.0;
			c = mix(mix(c, vec3(0.86, 0.07, 0.1), tail), vec3(1.0, 0.21, 0.13), brake);
		} else {
			if (vKind > 1.5) c = mix(c, vec3(1.0, 0.98, 0.88), lamps);
			// The lamps are a few pixels across: braking is seen by the red they throw on the white paint round them, by day as well.
			vec3 off = (vOwn - vec3(1.75, 2.05, -4.75)) / vec3(0.75, 0.6, 0.9);
			c = mix(c, vec3(1.0, 0.16, 0.12), brake * 0.65 * exp(-dot(off, off)));
		}
		gl_FragColor = vec4(c, solid);
	}`;
const LINE_VERTEX = `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const LINE = `uniform vec3 tint; uniform float solid; void main() { gl_FragColor = vec4(tint, solid); }`;

/** The ground the car's shadow and lights fall on: how far to each side, and how far behind and ahead. */
const GROUND = { side: 5.2, back: -8, ahead: 10.8 };
const GROUND_VERTEX = `varying vec2 vAt; void main() { vAt = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const GROUND_LIGHT = `
	uniform float dark, lamps, brake, fade; varying vec2 vAt;
	float round2(vec2 p, vec2 size, float r) { vec2 q = abs(p) - size + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
	void main() {
		float shade = smoothstep(1.5, -0.7, round2(vAt, vec2(2.1, 5.05), 1.2)); shade *= shade * mix(0.62, 0.5, dark);
		// The head lamps' two beams on the road, wider as they go, and the red of the tail lamps behind.
		float on = vAt.y - 4.7, wide = 0.75 + max(on, 0.0) * 0.27, side = (abs(vAt.x) - 1.45) / wide, reach = clamp(on / 6.1, 0.0, 1.0);
		float beam = lamps * exp(-side * side) * smoothstep(0.0, 1.1, on) * (1.0 - reach) * (1.0 - reach);
		float off = -4.6 - vAt.y, across = (abs(vAt.x) - 1.35) / (0.8 + max(off, 0.0) * 0.25), back = clamp(off / 3.4, 0.0, 1.0);
		float red = (0.2 * lamps + 0.5 * brake) * exp(-across * across) * smoothstep(-0.2, 0.9, off) * (1.0 - back) * (1.0 - back);
		gl_FragColor = vec4(vec3(1.0, 0.94, 0.78) * beam * 0.5 + vec3(0.95, 0.09, 0.08) * red, 1.0 - (1.0 - shade) * (1.0 - beam * 0.18) * (1.0 - red)) * fade;
	}`;

/** Not `instanceof`: the loader brings a copy of three.js of its own. */
const isMesh = (part: THREE.Object3D | undefined): part is THREE.Mesh => !!(part as THREE.Mesh | undefined)?.isMesh;

/** The car from its loaded file, which it takes over: the file's own materials go, and `dispose` lets go of the rest. `period` says what time of day the map shows. */
export function createBravaCar(model: THREE.Object3D, period: () => TimeOfDay): PuckModel {
	const body = model.getObjectByName("Body"), hubs = ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"].map(name => model.getObjectByName(name));
	// A very plain shape a little outside the car and its wheels, for the line round it in fog: the body itself, drawn again, would be twice the work.
	const around = model.getObjectByName("Outline");
	if (!isMesh(body) || !isMesh(around) || !hubs.every(isMesh)) throw new Error("The Brava's file has no body, no outline or not four wheels.");
	const shell: THREE.BufferGeometry = body.geometry, wheel: THREE.BufferGeometry = hubs[0].geometry, wide: THREE.BufferGeometry = around.geometry;
	model.traverse(part => { if (isMesh(part)) [part.material].flat().forEach((material: THREE.Material) => material.dispose()); });

	const light = { eye: { value: new THREE.Vector3(0, 1, 0) }, dark: { value: DARKNESS[period()] }, lamps: { value: lampsOn(period()) ? 1 : 0 }, brake: { value: 0 }, solid: { value: 1 }, fade: { value: 1 } };
	// The car marks its own pixels, so the outline it has in fog is only drawn round them (as the shuttle's is).
	const paint = () => new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: PAINT, uniforms: light, transparent: true, blending: THREE.NoBlending, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
	// The line marks its own too, so that where it lies behind itself it is no lighter.
	const line = { tint: { value: new THREE.Vector3(0.85, 0.9, 1) }, solid: { value: 0 } };
	const materials = [paint(), paint(),
		new THREE.ShaderMaterial({ vertexShader: LINE_VERTEX, fragmentShader: LINE, uniforms: line, transparent: true, depthTest: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp }),
		new THREE.ShaderMaterial({ vertexShader: GROUND_VERTEX, fragmentShader: GROUND_LIGHT, uniforms: light, transparent: true, premultipliedAlpha: true, depthWrite: false })] as const;
	const plate = new THREE.PlaneGeometry(GROUND.side * 2, GROUND.ahead - GROUND.back).rotateX(-Math.PI / 2).translate(0, 0, (GROUND.ahead + GROUND.back) / 2);

	const group = new THREE.Group(), sprung = new THREE.Group();
	const skin = new THREE.Mesh(shell, materials[0]), wheels = new THREE.InstancedMesh(wheel, materials[1], hubs.length), outline = new THREE.Mesh(wide, materials[2]), ground = new THREE.Mesh(plate, materials[3]);
	// The ground first (the pulse goes over the shadow), then the body, then the wheels (the far ones are not to show through it in fog), then the outline.
	[ground, skin, wheels, outline].forEach((mesh, i) => { mesh.renderOrder = i || -1; mesh.frustumCulled = false; });
	ground.position.y = -0.02; outline.visible = false;
	sprung.add(skin, outline);
	group.add(sprung, wheels, ground);
	group.scale.setScalar(SIZE);
	group.visible = false;
	skin.onBeforeRender = (_renderer, _scene, camera) => { eyeOf(camera.projectionMatrix, light.eye.value); };

	const lean = new Spring(), dip = new Spring(), place = new THREE.Matrix4(), turned = new THREE.Matrix4();
	let rolled = 0, steer = 0, stopping = false;
	const setWheels = () => {
		hubs.forEach((hub, i) => {
			// The right wheels are the left ones turned round: they roll outside of that turn, so all four go the same way.
			place.makeRotationY(hub.position.z > 0 ? -steer : 0).multiply(turned.makeRotationX(rolled)).multiply(turned.makeRotationFromQuaternion(hub.quaternion)).setPosition(hub.position);
			wheels.setMatrixAt(i, place);
		});
		wheels.instanceMatrix.needsUpdate = true;
	};
	setWheels();
	return {
		group, still: true,
		bounds: new THREE.Box3(new THREE.Vector3(-GROUND.side, -0.7, GROUND.back).multiplyScalar(SIZE), new THREE.Vector3(GROUND.side, 4.1, GROUND.ahead).multiplyScalar(SIZE)),
		update: (dt: number, speedMs: number, motion: Motion) => {
			const moving = speedMs > 0.5;
			// Parked, the wheels stay as they were left.
			if (moving) {
				rolled = (rolled + rollStep(speedMs, dt)) % (2 * Math.PI);
				steer += (steerFor(motion.turn, speedMs) - steer) * Math.min(1, dt * 6);
				setWheels();
			}
			sprung.rotation.set(dip.update(dt, moving ? dipFor(motion.accel) : 0), 0, -lean.update(dt, moving ? leanFor(motion.turn, speedMs) : 0));
			stopping = braking(stopping, speedMs, motion.accel);
			// Lamps come on quickly, as bulbs do. The dark comes slowly, with the map's own.
			const towards = (uniform: { value: number }, goal: number, rate: number) => { uniform.value += (goal - uniform.value) * Math.min(1, dt * rate); };
			towards(light.brake, stopping ? 1 : 0, 14); towards(light.lamps, lampsOn(period()) ? 1 : 0, 6); towards(light.dark, DARKNESS[period()], 0.5);
		},
		fog: (over: number) => {
			// Solid, it is not mixed with what is behind it. That is less work, and with it the smoothed edges of some triangles let the dark inside through, as specks.
			for (const material of [materials[0], materials[1]]) material.blending = over > 0 ? THREE.NormalBlending : THREE.NoBlending;
			light.solid.value = 1 - 0.85 * over; light.fade.value = 1 - over; line.solid.value = 0.9 * over;
			outline.visible = over > 0;
		},
		dispose: () => { for (const thing of [shell, wheel, wide, plate, wheels, ...materials]) thing.dispose(); },
	};
}
