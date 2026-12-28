/**
 * The circuit board's car: a pulse of electricity. A white-hot arrowhead with a jagged bolt behind it that grows with the speed,
 * small arcs jumping off its sides, and hot sparks thrown forward under hard braking. Parked, it only crackles now and then.
 * All the electricity is one mesh of flat ribbons, so it costs one draw call.
 */
import * as THREE from "three";
import type { PuckModel } from "../lib/pacmanModel";

type Vec = readonly [x: number, y: number, z: number];

export const HARD_BRAKING = -3.2;
const FULL_SPEED = 30;
/** How far behind the arrowhead the bolt reaches, in the scene's units: nothing when parked, then from a stub to a long tail. */
export const boltLength = (speedMs: number): number => speedMs <= 0.5 ? 0 : 3.6 + 4.6 * Math.min(1, speedMs / FULL_SPEED);
/** How many arcs jump at once while driving. */
export const arcCount = (speedMs: number): number => speedMs <= 0.5 ? 0 : 3 + Math.round(3 * Math.min(1, speedMs / FULL_SPEED));

/** The arrowhead: its outline seen from above, nose first, and the point it rises to. */
const NOSE: Vec = [0, 0.7, 4.6], LEFT: Vec = [2.9, 0.45, -2.9], RIGHT: Vec = [-2.9, 0.45, -2.9], NOTCH: Vec = [0, 0.7, -1.5], TOP: Vec = [0, 1.9, -0.5];
const BOLTS = 2, ARCS = 6, SPARKS = 20, RIBBONS = BOLTS + ARCS + SPARKS;
/** Points along a ribbon. */
export const POINTS = 8;
/** What the electricity can reach. */
const REACH = new THREE.Box3(new THREE.Vector3(-6.4, 0, -10.4), new THREE.Vector3(6.4, 2.4, 8.6));

/** A crooked line between two points. `wild` is how far it strays to the side, none at its ends. */
export function crooked(from: Vec, to: Vec, wild: number, points = POINTS, random: () => number = Math.random): Vec[] {
	const dx = to[0] - from[0], dz = to[2] - from[2], long = Math.hypot(dx, dz) || 1;
	return Array.from({ length: points }, (_, i) => {
		const t = i / (points - 1), stray = i === 0 || i === points - 1 ? 0 : (i % 2 ? 1 : -1) * wild * (0.35 + 0.65 * random());
		return [from[0] + dx * t - (dz / long) * stray, from[1] + (to[1] - from[1]) * t, from[2] + dz * t + (dx / long) * stray];
	});
}

const VERTEX = `
	attribute float edge; attribute float power; attribute float heat; varying float vEdge; varying float vPower; varying float vHeat;
	void main() { vEdge = edge; vPower = power; vHeat = heat; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
/** White in the middle, coloured round it, and a dark edge so it shows on a gold road and on its own bright track. Heat 0 is blue, 1 violet, 2 the orange of sparks. */
const FRAGMENT = `
	varying float vEdge; varying float vPower; varying float vHeat;
	void main() {
		float from = abs(vEdge), core = 1.0 - smoothstep(0.26, 0.42, from), dark = smoothstep(0.66, 0.84, from);
		vec3 colour = vHeat < 1.0 ? mix(vec3(0.05, 0.72, 1.0), vec3(0.62, 0.42, 1.0), vHeat) : mix(vec3(0.62, 0.42, 1.0), vec3(1.0, 0.55, 0.1), vHeat - 1.0);
		gl_FragColor = vec4(mix(mix(colour, vHeat > 1.5 ? vec3(0.45, 0.1, 0.02) : vec3(0.02, 0.05, 0.2), dark), vec3(1.0), core), (1.0 - smoothstep(0.78, 1.0, from)) * vPower);
	}`;
const HALO_VERTEX = "varying vec2 vAt; void main() { vAt = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
const HALO_FRAGMENT = `
	varying vec2 vAt; uniform float power; uniform float brake;
	void main() {
		float far = length(vAt), light = pow(max(0.0, 1.0 - far), 1.6);
		gl_FragColor = vec4(mix(vec3(0.12, 0.6, 1.0), vec3(1.0, 0.42, 0.12), brake), light * power);
	}`;

/** Flat triangles, each corner with its own colour. */
function facets(triangles: readonly (readonly [Vec, Vec, Vec, number, number, number])[]): THREE.BufferGeometry {
	const geometry = new THREE.BufferGeometry(), split = (hex: number) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(triangles.flatMap(([a, b, c]) => [...a, ...b, ...c]), 3));
	geometry.setAttribute("color", new THREE.Float32BufferAttribute(triangles.flatMap(([, , , a, b, c]) => [...split(a), ...split(b), ...split(c)]), 3));
	return geometry;
}
/** The arrowhead's outline, larger by `by` all round and lying at one height. */
function outline(by: number, y: number, colour: number): THREE.BufferGeometry {
	const nose: Vec = [0, y, NOSE[2] + by * 2], left: Vec = [LEFT[0] + by * 1.25, y, LEFT[2] - by * 1.1], right: Vec = [-left[0], y, left[2]], notch: Vec = [0, y, NOTCH[2] - by];
	return facets([[nose, left, notch, colour, colour, colour], [nose, right, notch, colour, colour, colour]]);
}

interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number }

export function createSpark(): PuckModel {
	const group = new THREE.Group();
	group.visible = false;
	// Called see-through only so that it is drawn in its turn, over the halo and the start of the bolt.
	const solid = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true });
	const halo = new THREE.ShaderMaterial({ vertexShader: HALO_VERTEX, fragmentShader: HALO_FRAGMENT, uniforms: { power: { value: 0.6 }, brake: { value: 0 } }, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
	const electric = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide });

	const haloShape = new THREE.PlaneGeometry(11, 15).rotateX(-Math.PI / 2);
	const haloMesh = new THREE.Mesh(haloShape, halo);
	// A dark rim keeps the white arrowhead clear of a gold road and of its own bright track.
	const rimShape = outline(0.62, 0.1, 0x03141f), edgeShape = outline(0.2, 0.3, 0x12c8ff);
	const headShape = facets([
		[NOSE, LEFT, TOP, 0xffffff, 0xc9f8ff, 0xffffff], [NOSE, RIGHT, TOP, 0xf2fdff, 0x8ee8ff, 0xe6fbff],
		[TOP, LEFT, NOTCH, 0xdffaff, 0x6fdcff, 0x8fe6ff], [TOP, RIGHT, NOTCH, 0xbdf1ff, 0x3fc0f5, 0x62d2fa],
	]);
	const rim = new THREE.Mesh(rimShape, solid), edge = new THREE.Mesh(edgeShape, solid), head = new THREE.Mesh(headShape, solid);

	const corners = RIBBONS * POINTS * 2, shape = new THREE.BufferGeometry();
	const at = new Float32Array(corners * 3), power = new Float32Array(corners), heat = new Float32Array(corners), across = Float32Array.from({ length: corners }, (_, i) => i % 2 ? 1 : -1), order: number[] = [];
	for (let r = 0; r < RIBBONS; r++) for (let i = 0; i < POINTS - 1; i++) { const a = (r * POINTS + i) * 2; order.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
	const position = new THREE.BufferAttribute(at, 3), powers = new THREE.BufferAttribute(power, 1), heats = new THREE.BufferAttribute(heat, 1);
	for (const [name, attribute] of [["position", position], ["power", powers], ["heat", heats]] as const) shape.setAttribute(name, attribute.setUsage(THREE.DynamicDrawUsage));
	shape.setAttribute("edge", new THREE.BufferAttribute(across, 1));
	shape.setIndex(order);
	const ribbons = new THREE.Mesh(shape, electric);
	// It moves about, so the size it had to begin with says nothing about whether it is in view.
	ribbons.frustumCulled = false;
	[haloMesh, rim, ribbons, edge, head].forEach((mesh, i) => { mesh.renderOrder = i; group.add(mesh); });

	/** Lays a ribbon along a line, `wide` at its start and thinner to its end. */
	const lay = (ribbon: number, line: readonly Vec[], wide: number, thin: number, strength: number, hot: number): void => {
		for (let i = 0; i < POINTS; i++) {
			const p = line[Math.min(i, line.length - 1)], a = line[Math.max(0, Math.min(i, line.length - 1) - 1)], b = line[Math.min(i + 1, line.length - 1)];
			const dx = b[0] - a[0], dz = b[2] - a[2], long = Math.hypot(dx, dz) || 1, t = i / (POINTS - 1), half = (wide + (thin - wide) * t) / 2;
			for (let side = 0; side < 2; side++) {
				const v = (ribbon * POINTS + i) * 2 + side, by = side ? half : -half;
				at[v * 3] = p[0] - (dz / long) * by; at[v * 3 + 1] = p[1]; at[v * 3 + 2] = p[2] + (dx / long) * by;
				power[v] = strength; heat[v] = hot;
			}
		}
	};
	const hide = (ribbon: number) => power.fill(0, ribbon * POINTS * 2, (ribbon + 1) * POINTS * 2);

	const arcs = new Array<number>(ARCS).fill(0), sparks = Array.from({ length: SPARKS }, (): Spark => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0 }));
	let clock = 0, nextJump = 0, nextSpark = 0, braking = 0;

	/** An arc from somewhere along a side of the arrowhead to the board next to it, swept back by the speed. */
	const jump = (arc: number, speed: number): void => {
		const side = arc % 2 ? -1 : 1, t = 0.15 + 0.8 * Math.random(), from: Vec = [side * LEFT[0] * t, 0.7, NOSE[2] + (LEFT[2] - NOSE[2]) * t];
		const out = 2.1 + 1.5 * Math.random(), to: Vec = [Math.max(-5.6, Math.min(5.6, from[0] + side * out)), 0.15, from[2] + 1.1 - Math.random() * 1.4 - 2.6 * speed];
		lay(BOLTS + arc, crooked(from, to, 0.75, 4), 1.7, 1.0, 1, arc % 3 === 2 ? 1 : 0.15);
	};
	const crackle = (speedMs: number, accel: number): void => {
		const speed = Math.min(1, speedMs / FULL_SPEED), long = boltLength(speedMs) * (1 + Math.max(-0.25, Math.min(0.12, accel * 0.05)));
		if (long > 0) {
			const end = -1.4 - long;
			lay(0, crooked([0, 0.5, -1.4], [0, 0.2, Math.max(-9.8, end)], 1.0, long > 6 ? 7 : 6), 3.2, 1.3, 1, 0.8);
			lay(1, crooked([0, 0.4, -1.6], [(Math.random() - 0.5) * 2.4, 0.2, Math.max(-9.8, end * 0.8)], 1.5, 5), 1.7, 0.9, 1, 0.1);
		} else { hide(0); hide(1); }
		const wanted = arcCount(speedMs);
		for (let i = 0; i < ARCS; i++) {
			// Parked: one jumps now and then, and flickers three times before it goes out.
			if (wanted) arcs[i] = i < wanted && Math.random() < 0.8 ? 1 : 0;
			else arcs[i] = arcs[i] > 0 ? arcs[i] - 1 : Math.random() < 0.035 ? 3 : 0;
			if (arcs[i]) jump(i, speed); else hide(BOLTS + i);
		}
	};
	const throwSparks = (dt: number, accel: number): void => {
		nextSpark -= dt;
		if (accel < HARD_BRAKING && nextSpark <= 0) {
			nextSpark = 0.045;
			for (let i = 0; i < 3; i++) {
				const spark = sparks.find(({ life }) => life <= 0), side = Math.random() < 0.5 ? -1 : 1;
				if (spark) Object.assign(spark, { x: side * (0.4 + Math.random() * 2), y: 0.6, z: 1 + Math.random() * 2.4, vx: side * (1 + Math.random() * 6), vy: 1.5 + Math.random() * 3.5, vz: 5 + Math.random() * 7, life: 0.35 + Math.random() * 0.25 });
			}
		}
		sparks.forEach((spark, i) => {
			const ribbon = BOLTS + ARCS + i;
			if (spark.life <= 0) return;
			spark.life -= dt; spark.vy -= 9 * dt;
			spark.x += spark.vx * dt; spark.y += spark.vy * dt; spark.z += spark.vz * dt;
			if (spark.life <= 0 || spark.y < 0 || Math.abs(spark.x) > REACH.max.x - 0.5 || spark.y > REACH.max.y || spark.z > REACH.max.z - 0.5) { spark.life = 0; hide(ribbon); return; }
			lay(ribbon, [[spark.x, spark.y, spark.z], [spark.x - spark.vx * 0.17, spark.y, spark.z - spark.vz * 0.17]], 0.95, 0.4, Math.min(1, spark.life * 6), 2);
		});
	};

	return {
		group, bounds: REACH.clone(),
		update: (dt, speedMs, { accel }) => {
			clock += dt;
			const speed = Math.min(1, speedMs / FULL_SPEED);
			braking += ((accel < HARD_BRAKING ? 1 : 0) - braking) * Math.min(1, dt * 8);
			halo.uniforms.brake.value = braking;
			halo.uniforms.power.value = (speedMs > 0.5 ? 0.62 + 0.2 * speed : 0.45) + 0.3 * braking + 0.1 * Math.sin(clock * (3 + 9 * speed));
			if (clock >= nextJump) { nextJump = clock + (speedMs > 0.5 ? 0.075 - 0.03 * speed : 0.09); crackle(speedMs, accel); }
			throwSparks(dt, accel);
			position.needsUpdate = powers.needsUpdate = heats.needsUpdate = true;
		},
		dispose: () => { for (const made of [haloShape, rimShape, edgeShape, headShape, shape, solid, halo, electric]) made.dispose(); },
	};
}
