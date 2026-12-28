import * as THREE from "three";
import type { PuckModel } from "../lib/pacmanModel";

/**
 * The Constellations style's car: a comet. A pointed crystal of ice is the head, so which way it faces is plain even when it is
 * parked, in a round glow that is brightest in front; behind streams a tail that grows with the speed and curves in bends. The
 * glow, tail and sparkles are three flat shapes worked out on the graphics card.
 */
const TAIL_PARKED = 8, TAIL_PER_MS = 1.25, TAIL_MOST = 38;
/** Half the width of the shape the tail is drawn in. Most of it is see-through. */
const TAIL_HALF = 5.4;
const GLOW = 7;
const SPARKLES = 22;
/** How far to a side it is ever drawn: the end of the longest tail in the tightest bend. */
const SIDE = TAIL_MOST * 0.32 + TAIL_HALF * 0.6;
/** How far it stretches behind the car at a speed, in the scene's units. */
export const tailLength = (speedMs: number): number => Math.min(TAIL_MOST, TAIL_PARKED + Math.max(0, speedMs) * TAIL_PER_MS);

/** The head: a ring of six corners, a long point in front and a short one behind. */
export function crystal(): Float32Array {
	const front = [0, 0, 5], back = [0, 0, -1.9], ring = [...Array(6)].map((_, i) => { const a = (i / 6) * 2 * Math.PI; return [Math.cos(a) * 2.1, Math.sin(a) * 1.3, i % 2 ? -0.4 : 0.2]; });
	return Float32Array.from(ring.flatMap((corner, i) => { const next = ring[(i + 1) % 6]; return [front, corner, next, back, next, corner].flat(); }));
}

// Seen from above with the front (+Z) up the screen, +X is to the left.
const BEND = "float bend(float v) { return -turn * v * v * length * 0.32; }";
const TAIL_SHAPE = `uniform float length, turn; varying vec2 at; ${BEND}
void main() { at = uv; float v = 1.0 - uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4((uv.x * 2.0 - 1.0) * ${TAIL_HALF.toFixed(1)} + bend(v), 0.9, 0.6 - v * length, 1.0); }`;
// Two tails in one, as comets have: a wide pale one of dust, and a thin bright blue one of gas down the middle.
const TAIL_PAINT = `uniform float time, length, power; varying vec2 at;
void main() {
	float v = 1.0 - at.y, u = at.x * 2.0 - 1.0, wide = mix(0.42, 1.0, v), across = abs(u) / wide, rays = u / wide;
	float flow = v * length * 0.5 - time * 2.4;
	float streaks = 0.8 + min(0.2, v) * sin(rays * 11.0 + 1.4 * sin(flow * 0.5 + rays * 3.0));
	float fade = pow(1.0 - v, 0.9);
	float dust = exp(-across * across * 2.1) * streaks * fade * 1.15 * smoothstep(1.0, 0.7, abs(u));
	float thin = abs(u) / (0.2 + 0.16 * v), gas = exp(-thin * thin * 1.6) * fade * (0.88 + 0.12 * sin(flow * 1.7));
	float light = clamp(dust + gas * (1.0 - dust), 0.0, 1.0) * power;
	vec3 colour = mix(mix(vec3(0.52, 0.5, 1.0), vec3(0.56, 0.9, 1.0), fade), vec3(0.95, 0.99, 1.0), gas);
	gl_FragColor = vec4(colour, light);
}`;
const GLOW_SHAPE = `varying vec2 at; void main() { at = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(at.x * ${GLOW.toFixed(1)}, 0.5, at.y * ${GLOW.toFixed(1)} + 0.8, 1.0); }`;
// Drawn out to a drop behind. Darker than the map just outside the light, so the head stands out on a pale line too.
const GLOW_PAINT = `uniform float beat; varying vec2 at;
void main() {
	vec2 p = vec2(at.x, at.y > 0.0 ? at.y : at.y * 0.72);
	float r = length(p), edge = smoothstep(1.0, 0.7, length(at));
	float light = clamp(1.25 * exp(-pow(r * 1.95 / beat, 2.0)), 0.0, 1.0) * edge, shade = 0.6 * smoothstep(1.0, 0.4, r) * edge;
	float alpha = light + shade * (1.0 - light);
	gl_FragColor = vec4(mix(vec3(0.01, 0.02, 0.1), mix(vec3(0.25, 0.55, 1.0), vec3(0.85, 0.96, 1.0), light * light), light / max(alpha, 0.001)), alpha);
}`;
const SPARK_SHAPE = `uniform float time, length, turn, moving; attribute vec3 seed; varying vec2 at; varying float shine; ${BEND}
void main() {
	at = uv * 2.0 - 1.0;
	float v = fract(seed.x + time * mix(0.06, 0.5, moving) * (0.6 + 0.8 * seed.z)), side = (seed.y * 2.0 - 1.0) * mix(1.0, 3.6, v);
	shine = (1.0 - v) * smoothstep(0.0, 0.12, v) * (0.55 + 0.45 * sin(time * 7.0 * (0.5 + seed.z) + seed.y * 40.0));
	vec2 corner = at * (0.7 + 0.75 * seed.z);
	gl_Position = projectionMatrix * modelViewMatrix * vec4(side + bend(v) + corner.x, 1.2, -1.0 - v * (length - 2.0) + corner.y, 1.0);
}`;
// A star with four points.
const SPARK_PAINT = "varying vec2 at; varying float shine; void main() { vec2 a = abs(at); float star = clamp(0.09 / (a.x * a.y * 14.0 + 0.06) - 0.12, 0.0, 1.0) * smoothstep(1.0, 0.2, length(at)); gl_FragColor = vec4(0.94, 0.98, 1.0, star * shine); }";

export function createComet(): PuckModel {
	const share = { time: { value: 0 }, length: { value: TAIL_PARKED }, turn: { value: 0 }, power: { value: 0.8 }, moving: { value: 0 }, beat: { value: 1 } };
	const group = new THREE.Group(), made: { dispose: () => void }[] = [];
	const add = (geometry: THREE.BufferGeometry, material: THREE.Material, order: number): THREE.Mesh => {
		const mesh = new THREE.Mesh(geometry, material);
		// Where they are is worked out on the graphics card, so they can not be judged to be out of sight.
		mesh.frustumCulled = false; mesh.renderOrder = order;
		made.push(geometry, material);
		group.add(mesh);
		return mesh;
	};
	const light = (vertexShader: string, fragmentShader: string) => new THREE.ShaderMaterial({ uniforms: share, vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
	add(new THREE.PlaneGeometry(1, 1), light(GLOW_SHAPE, GLOW_PAINT), 0);
	add(new THREE.PlaneGeometry(1, 1, 1, 16), light(TAIL_SHAPE, TAIL_PAINT), 1);

	const quad = new THREE.PlaneGeometry(1, 1), sparks = new THREE.InstancedBufferGeometry();
	sparks.index = quad.index;
	sparks.setAttribute("position", quad.getAttribute("position")); sparks.setAttribute("uv", quad.getAttribute("uv"));
	sparks.setAttribute("seed", new THREE.InstancedBufferAttribute(Float32Array.from({ length: SPARKLES * 3 }, (_, i) => ((i + 1) * [0.618034, 0.754878, 0.56984][i % 3]) % 1), 3));
	sparks.instanceCount = SPARKLES;
	add(sparks, light(SPARK_SHAPE, SPARK_PAINT), 2);

	const ice = new THREE.BufferGeometry();
	ice.setAttribute("position", new THREE.BufferAttribute(crystal(), 3));
	ice.computeVertexNormals();
	const head = add(ice, new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: new THREE.Color().setRGB(0.45, 0.62, 0.78, THREE.LinearSRGBColorSpace), flatShading: true, transparent: true }), 3);
	head.position.y = 1.9;
	// Cold light: blue in the shade, white where the sun is.
	const shade = new THREE.Color().setRGB(0.42, 0.62, 1, THREE.LinearSRGBColorSpace);
	group.add(new THREE.AmbientLight(shade, 1));
	const sun = new THREE.DirectionalLight(0xffffff, 1.9);
	sun.position.set(1.6, 4, 1.6);
	group.add(sun);
	group.visible = false;

	return {
		group,
		bounds: new THREE.Box3(new THREE.Vector3(-SIDE, 0, -TAIL_MOST), new THREE.Vector3(SIDE, 3.6, GLOW + 1)),
		update: (dt, speedMs, motion) => {
			const ease = 1 - Math.exp(-dt * 2.2), moving = Math.min(1, speedMs / 4);
			share.time.value = (share.time.value + dt) % 1000;
			// Its foot down, it burns brighter and longer; braking, it draws in.
			const push = Math.max(-1, Math.min(1, motion.accel / 3));
			share.length.value += (Math.min(TAIL_MOST, tailLength(speedMs) * (1 + 0.25 * push)) - share.length.value) * ease;
			share.power.value += (0.8 + 0.2 * moving + 0.12 * push - share.power.value) * ease;
			share.moving.value += (moving - share.moving.value) * ease;
			// In a bend it curves back along the way the car has come, which is on the inside.
			share.turn.value += (Math.max(-1, Math.min(1, motion.turn / 40)) - share.turn.value) * ease;
			// Parked, it breathes.
			share.beat.value = 1 + 0.22 * (1 - share.moving.value) * Math.sin(share.time.value * 2.1);
			head.rotation.z = Math.sin(share.time.value * 0.9) * 0.16;
		},
		dispose: () => { quad.dispose(); made.forEach(part => part.dispose()); },
	};
}
