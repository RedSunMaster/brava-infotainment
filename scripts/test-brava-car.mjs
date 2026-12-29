// The Brava as the car on the map: its file, how it rolls, steers, leans and lights up, and the setting that chooses it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";
// As in the app, the loader brings a three.js of its own: the car must not mind.
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), require = createRequire(import.meta.url);
function load(name) {
	const module = { exports: {} };
	const js = ts.transpileModule(readFileSync(join(root, "src/lib", `${name}.ts`), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
	new Function("require", "module", "exports", js)(require, module, module.exports);
	return module.exports;
}
const THREE = require("three"), brava = load("bravaCar"), cars = load("mapCars");
const file = readFileSync(join(root, "public/models/brava.glb"));
const read = async () => (await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), "")).scene;
const WHEELS = ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"], RADIUS = 0.729;
/** The car, and its parts as it draws them. */
async function make(period = "day") {
	const at = { period }, car = brava.createBravaCar(await read(), () => at.period), parts = [];
	car.group.traverse(part => { if (part.isMesh) parts.push(part); });
	const wheels = parts.find(part => part.isInstancedMesh), skin = parts.find(part => !part.isInstancedMesh && part.geometry.getAttribute("_kind")), [outline, ground] = [part => part.material.uniforms.tint, part => part.material.uniforms.fade && !part.geometry.getAttribute("_kind")].map(is => parts.find(is));
	const lamps = skin.material.uniforms;
	const go = (seconds, speed, { accel = 0, turn = 0 } = {}, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) car.update(dt, speed, { accel, turn, onScreen: 0 }); car.group.updateMatrixWorld(true); };
	return { at, car, parts, wheels, skin, outline, ground, lamps, go };
}
const wheelAt = (wheels, i) => { const matrix = new THREE.Matrix4(); wheels.getMatrixAt(i, matrix); return matrix; };

test("the file is small, plain and within what the car computer can spare", async () => {
	assert.ok(file.length <= 350 * 1024, `${file.length} bytes`);
	const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)));
	assert.equal(json.images, undefined); assert.equal(json.extensionsRequired, undefined); assert.equal(json.animations, undefined);
	const scene = await read(), shapes = new Set();
	let triangles = 0;
	scene.traverse(({ isMesh, geometry }) => { if (isMesh) { triangles += geometry.index.count / 3; shapes.add(geometry); } });
	assert.ok(triangles > 6000 && triangles <= 12000, `${triangles} triangles`);
	assert.equal(shapes.size, 3, "a body, one wheel used four times, and the outline");
	const plain = scene.getObjectByName("Outline").geometry;
	for (const shape of shapes) assert.deepEqual(Object.keys(shape.attributes).sort(), shape === plain ? ["position"] : ["_kind", "color", "normal", "position"]);
});

test("it is a Brava, front to +Z, standing on the ground in the middle", async () => {
	const scene = await read();
	scene.getObjectByName("Outline").removeFromParent();
	const { min, max } = new THREE.Box3().setFromObject(scene);
	assert.ok(Math.abs(min.y) < 0.01 && Math.abs(min.x + max.x) < 0.01 && Math.abs(min.z + max.z) < 0.01);
	// The real one is 4.19 m long, 1.74 m wide without its mirrors and 1.4 m high.
	assert.ok(Math.abs((max.z - min.z) / 2.5 - 4.19) < 0.03 && Math.abs(max.y / 2.5 - 1.41) < 0.05);
	const { position, normal, _kind: kind } = scene.getObjectByName("Body").geometry.attributes, boxes = [0, 1, 2, 3].map(() => new THREE.Box3()), at = new THREE.Vector3();
	for (let i = 0; i < position.count; i++) {
		boxes[kind.getX(i)].expandByPoint(at.fromBufferAttribute(position, i));
		assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 0.02);
		// The roof's paint and all that is on top faces up.
		if (at.y > max.y - 0.1) assert.ok(normal.getY(i) > 0.3);
	}
	const [, glass, head, tail] = boxes;
	assert.ok(boxes.every(box => !box.isEmpty()));
	assert.ok(head.min.z > 4.2 && tail.max.z < -4.2, "head lamps at the front, tail lamps at the back");
	for (const lamps of [head, tail]) assert.ok(Math.abs(lamps.min.x + lamps.max.x) < 0.01 && lamps.max.x > 1.5, "one at each side");
	assert.ok(glass.min.y > head.max.y && glass.max.y > 3);
});

test("no triangle of it is inside out, and the outline is closed", async () => {
	const scene = await read(), [a, b, c, way, one] = Array.from({ length: 5 }, () => new THREE.Vector3());
	for (const name of ["Body", "Wheel_FL"]) {
		const { index, attributes: { position, normal } } = scene.getObjectByName(name).geometry;
		for (let i = 0; i < index.count; i += 3) {
			way.set(0, 0, 0);
			[a, b, c].forEach((corner, k) => { corner.fromBufferAttribute(position, index.getX(i + k)); way.add(one.fromBufferAttribute(normal, index.getX(i + k))); });
			assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).dot(way) > 0, `${name} at ${a.toArray()}`);
		}
	}
	const { index, attributes: { position } } = scene.getObjectByName("Outline").geometry, sides = new Map(), at = i => [position.getX(i), position.getY(i), position.getZ(i)].map(v => v.toFixed(4)).join();
	for (let i = 0; i < index.count; i++) { const from = at(index.getX(i)), to = at(index.getX(i % 3 === 2 ? i - 2 : i + 1)); sides.set(`${from}|${to}`, (sides.get(`${from}|${to}`) ?? 0) + 1); }
	for (const [side, uses] of sides) assert.ok(uses === 1 && sides.get(side.split("|").reverse().join("|")) === 1, side);
});

test("the wheels stand on the ground, in their arches, and stay in the car when steered", async () => {
	const scene = await read(), body = scene.getObjectByName("Body").geometry.getAttribute("position"), hubs = WHEELS.map(name => scene.getObjectByName(name).position);
	for (const [i, { x, y, z }] of hubs.entries()) {
		assert.equal(Math.sign(x), i % 2 ? -1 : 1, "left is +X"); assert.equal(Math.sign(z), i < 2 ? 1 : -1);
		assert.ok(Math.abs(y - RADIUS) < 0.01);
		let over = Infinity;
		for (let p = 0; p < body.count; p++) {
			if (body.getX(p) * Math.sign(x) < 1.9 || Math.abs(body.getZ(p) - z) > RADIUS) continue;
			const away = Math.hypot(body.getY(p) - y, body.getZ(p) - z);
			assert.ok(away > RADIUS * 0.93, `a panel over ${WHEELS[i]}`);
			if (body.getY(p) > y) over = Math.min(over, away);
		}
		assert.ok(over < RADIUS * 1.35, `${WHEELS[i]} has its arch round it`);
	}
	const { go, wheels } = await make(), at = new THREE.Vector3(), corners = wheels.geometry.getAttribute("position");
	go(3, 4, { turn: 60 });
	for (let i = 0; i < 4; i++) for (let p = 0; p < corners.count; p++) assert.ok(Math.abs(at.fromBufferAttribute(corners, p).applyMatrix4(wheelAt(wheels, i)).x) < 2.4);
});

test("all four wheels roll forwards, as fast as the road goes by, and never look as if they turn back", async () => {
	const { car, wheels, go } = await make(), top = new THREE.Vector3(), moved = [];
	go(0.5, 10);
	for (let i = 0; i < 4; i++) {
		// The part of the tyre that is on top now, on the wheel itself: where does it go?
		const hub = new THREE.Vector3().setFromMatrixPosition(wheelAt(wheels, i)), mark = hub.clone().setY(hub.y + RADIUS).applyMatrix4(wheelAt(wheels, i).invert());
		moved.push([i, hub, mark]);
	}
	car.update(1 / 60, 10, { accel: 0, turn: 0, onScreen: 0 });
	for (const [i, hub, mark] of moved) { top.copy(mark).applyMatrix4(wheelAt(wheels, i)); assert.ok(top.z > hub.z + 0.02 && Math.abs(top.x - hub.x) < 0.01, WHEELS[i]); }
	assert.equal(brava.rollStep(0, 1), 0);
	for (let speed = 1; speed < 60; speed++) {
		assert.ok(brava.rollStep(speed, 1 / 60) >= brava.rollStep(speed - 1, 1 / 60));
		// Five spokes: past half the way to the next one, a wheel seems to turn the other way.
		for (const dt of [1 / 60, 1 / 30, 1 / 15, 0.1]) assert.ok(brava.rollStep(speed, dt) < (2 * Math.PI) / 5 / 2.5);
	}
});

test("the front wheels steer into the bend, and stay as they were left when parked", async () => {
	const { go, wheels } = await make(), ahead = i => new THREE.Vector3(1, 0, 0).transformDirection(wheelAt(wheels, i)).multiplyScalar(i % 2 ? -1 : 1);
	go(2, 6, { turn: 25 });
	// Seen from above with the front up, the car's right is -X. Steered right, the axle's left end is further forward.
	for (const i of [0, 1]) assert.ok(ahead(i).z > 0.1, WHEELS[i]);
	for (const i of [2, 3]) assert.ok(Math.abs(ahead(i).z) < 1e-6, WHEELS[i]);
	const left = wheels.instanceMatrix.array.slice();
	go(2, 0);
	assert.deepEqual(wheels.instanceMatrix.array, left);
	go(2, 6, { turn: -25 });
	for (const i of [0, 1]) assert.ok(ahead(i).z < -0.1, WHEELS[i]);
	assert.ok(brava.steerFor(4, 30) < 0.05, "hardly at all on the open road");
	assert.equal(brava.steerFor(400, 3), -brava.steerFor(-400, 3));
});

test("it dips its nose braking, sits back pulling away, leans out of a bend, and settles", async () => {
	const { go, skin } = await make(), at = (x, z) => new THREE.Vector3(x, 1, z).applyMatrix4(skin.matrixWorld).y;
	go(2, 12, { accel: -3 }); assert.ok(at(0, 5) < at(0, -5) - 0.2);
	go(2, 12, { accel: 2 }); assert.ok(at(0, 5) > at(0, -5) + 0.1);
	go(2, 12, { turn: 20 }); assert.ok(at(2, 0) < at(-2, 0) - 0.1, "to its left in a bend to the right");
	go(2, 0); assert.ok(Math.abs(at(0, 5) - at(0, -5)) < 0.01 && Math.abs(at(2, 0) - at(-2, 0)) < 0.01);
	// A bad fix, or a frame that took a tenth of a second, does not throw it about.
	const spring = new brava.Spring();
	for (let i = 0; i < 300; i++) assert.ok(Math.abs(spring.update(0.1, brava.dipFor(i % 20 < 10 ? 60 : -60))) < 0.09);
	for (const accel of [-60, 60]) assert.ok(Math.abs(brava.dipFor(accel)) <= 0.05 && Math.abs(brava.leanFor(accel * 10, 40)) <= 0.07);
});

test("the brake lamps light up when it brakes, without flickering, and not when it is parked", async () => {
	const { go, lamps } = await make();
	go(1, 12); assert.equal(lamps.brake.value, 0);
	go(1, 12, { accel: -0.5 }); assert.ok(lamps.brake.value < 0.01, "letting go of the pedal is not braking");
	go(0.3, 12, { accel: -2 }); assert.ok(lamps.brake.value > 0.9);
	go(1, 12, { accel: -0.5 }); assert.ok(lamps.brake.value > 0.9, "still braking, a little less");
	go(1, 12, { accel: 0.5 }); assert.ok(lamps.brake.value < 0.01);
	go(1, 0, { accel: -3 }); assert.ok(lamps.brake.value < 0.01);
	assert.equal(brava.braking(false, 12, -0.5), false); assert.equal(brava.braking(true, 12, -0.5), true);
});

test("its lights are on from dusk to dawn, from the first frame, and follow the map while it is parked", async () => {
	for (const [period, on] of [["day", 0], ["dawn", 1], ["dusk", 1], ["night", 1]]) assert.equal((await make(period)).lamps.lamps.value, on, period);
	const { at, go, lamps, wheels, ground } = await make();
	for (const { material } of [wheels, ground]) for (const name of ["lamps", "dark", "brake"]) assert.equal(material.uniforms[name], lamps[name], "all of it is lit alike");
	at.period = "night"; go(12, 0);
	assert.ok(lamps.lamps.value > 0.99 && lamps.dark.value > 0.99);
	at.period = "day"; go(12, 0);
	assert.ok(lamps.lamps.value < 0.01 && lamps.dark.value < 0.01);
});

test("it knows where the map is seen from, however far away it is drawn", () => {
	for (const [x, y, z] of [[0, 90, -1], [30, 60, -70], [-5, 400, 200]]) for (const size of [1, 1e-7]) {
		const camera = new THREE.PerspectiveCamera(37, 0.56, 1, 2000);
		camera.position.set(x, y, z).multiplyScalar(size); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
		const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).scale(new THREE.Vector3(size, size, size));
		assert.ok(brava.eyeOf(matrix, new THREE.Vector3()).distanceTo(new THREE.Vector3(x, y, z)) < 0.01);
	}
});

test("it takes three draws, and a fourth for its outline in fog, and never more than 12,000 triangles", async () => {
	const { car, parts, skin, wheels, outline, lamps } = await make(), shown = () => parts.filter(part => part.visible);
	const triangles = () => shown().reduce((sum, { geometry, count = 1 }) => sum + (geometry.index.count / 3) * count, 0);
	car.fog(0);
	assert.equal(shown().length, 3); assert.equal(lamps.solid.value, 1);
	// Solid, it is not mixed with what is behind it: that let the dark inside show as specks along some triangles' edges.
	for (const { material } of [skin, wheels]) assert.equal(material.blending, THREE.NoBlending);
	car.fog(1);
	for (const { material } of [skin, wheels]) assert.equal(material.blending, THREE.NormalBlending);
	assert.equal(shown().length, 4); assert.ok(triangles() <= 12002, `${triangles()} triangles with the ground's two`); assert.ok(outline.material.uniforms.solid.value > 0.8 && lamps.solid.value < 0.2 && lamps.fade.value === 0);
	car.fog(0);
	assert.equal(shown().length, 3);
	assert.ok(car.still, "parked, it asks for nothing to be drawn");
});

test("the outline goes all round the car and its wheels, also when it steers and leans", async () => {
	const { parts, outline, ground, go } = await make(), at = new THREE.Vector3(), matrix = new THREE.Matrix4(), ray = new THREE.Raycaster(), out = new THREE.Vector3();
	outline.visible = true; outline.material.side = THREE.DoubleSide;
	for (const [speed, accel, turn] of [[0, 0, 0], [6, -5, 60]]) {
		go(2, speed, { accel, turn });
		for (const mesh of parts) if (mesh !== outline && mesh !== ground) {
			const corners = mesh.geometry.getAttribute("position");
			for (let copy = 0; copy < (mesh.count ?? 1); copy++) for (let i = 0; i < corners.count; i += 23) {
				at.fromBufferAttribute(corners, i);
				if (mesh.isInstancedMesh) { mesh.getMatrixAt(copy, matrix); at.applyMatrix4(matrix); }
				// From inside a closed shape, a line in any direction leaves it once more than it comes in.
				ray.set(at.applyMatrix4(mesh.matrixWorld), out.set(0.31, 0.83, 0.47).normalize());
				assert.ok(ray.intersectObject(outline).length % 2 === 1, `${mesh.isInstancedMesh ? WHEELS[copy] : "the body"} at ${at.toArray()} is outside it`);
			}
		}
	}
});

test("it stays inside its bounds however it is driven", async () => {
	const { car, parts, go } = await make("night"), at = new THREE.Vector3(), matrix = new THREE.Matrix4();
	const { min, max } = car.bounds;
	assert.ok(max.x - min.x < 16 && max.z - min.z < 25, "the canvas would be big");
	// The outline in fog is wider than the car.
	car.fog(1);
	const roomy = car.bounds.clone().expandByScalar(0.05);
	for (const [speed, accel, turn] of [[0, 0, 0], [14, -9, 0], [14, 9, 0], [9, 0, 60], [9, -9, -60]]) {
		go(2, speed, { accel, turn });
		for (const mesh of parts) {
			const corners = mesh.geometry.getAttribute("position");
			for (let copy = 0; copy < (mesh.count ?? 1); copy++) for (let i = 0; i < corners.count; i += 3) {
				at.fromBufferAttribute(corners, i);
				if (mesh.isInstancedMesh) { mesh.getMatrixAt(copy, matrix); at.applyMatrix4(matrix); }
				assert.ok(roomy.containsPoint(at.applyMatrix4(mesh.matrixWorld)), `${at.toArray()} at ${speed} m/s, ${accel}, ${turn}`);
			}
		}
	}
});

test("it lets go of all it made, and of what came with the file", async () => {
	const scene = await read(), made = new Set(), gone = new Set(), watch = thing => { if (!made.has(thing)) { made.add(thing); thing.addEventListener("dispose", () => gone.add(thing)); } };
	const own = new Set();
	scene.traverse(({ isMesh, geometry, material }) => { if (isMesh) { watch(geometry); watch(material); own.add(material); } });
	const car = brava.createBravaCar(scene, () => "day");
	for (const material of own) assert.ok(gone.has(material), "the file's own materials are not used");
	car.group.traverse(part => { if (part.isMesh) { watch(part.geometry); watch(part.material); if (part.isInstancedMesh) watch(part); } });
	car.dispose();
	assert.ok(made.size >= 10);
	for (const thing of made) assert.ok(gone.has(thing), `${thing.type ?? "wheels"} was not let go`);
});

test("a file that is not the car is refused, so the shuttle stays", async () => {
	assert.throws(() => brava.createBravaCar(new THREE.Group(), () => "day"));
	for (const part of ["Body", "Wheel_RR", "Outline"]) {
		const scene = await read();
		scene.getObjectByName(part).removeFromParent();
		assert.throws(() => brava.createBravaCar(scene, () => "day"), undefined, part);
	}
});

test("the setting takes only the cars there are, is kept for each profile, and says what it is plainly", () => {
	assert.deepEqual(cars.MAP_CARS.map(({ id }) => id), ["brava", "shuttle"]);
	for (const { id, name } of cars.MAP_CARS) { assert.ok(cars.isMapCar(id)); assert.doesNotMatch(name, /[\u2013\u2014]/); }
	for (const wrong of ["", "Brava", "default", null, undefined, 1, {}, ["brava"]]) assert.equal(cars.isMapCar(wrong), false);
	// Profiles keep every setting under a "brava-" key.
	assert.match(cars.MAP_CAR_KEY, /^brava-/);
	assert.match(readFileSync(join(root, "src/App.tsx"), "utf8"), /usePersistentState<MapCar>\(MAP_CAR_KEY, "shuttle", isMapCar\)/, "nothing changes until it is chosen");
});
