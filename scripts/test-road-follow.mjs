import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const loaded = new Map();
function load(path) {
 if (loaded.has(path)) return loaded.get(path);
 const compiled = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText;
 const module = { exports: {} };
 new Function("require", "module", "exports", compiled)(name => name.startsWith(".") ? load(resolve(dirname(path), name + ".ts")) : require(name), module, module.exports);
 loaded.set(path, module.exports);
 return module.exports;
}
const { RoadFollower } = load(fileURLToPath(new URL("../src/lib/roadFollow.ts", import.meta.url)));

// A little town in metres east and north of a point: a main road, a street 30 m north of it, and a side road off the main road.
const LAT = -43;
const at = (east, north) => [172 + east / (111_320 * Math.cos((LAT * Math.PI) / 180)), LAT + north / 110_540];
const metres = ([lng, lat]) => [(lng - 172) * 111_320 * Math.cos((LAT * Math.PI) / 180), (lat - LAT) * 110_540];
const way = (...points) => points.flatMap(([e, n]) => at(e, n));
const ROADS = [way([0, 0], [200, 0]), way([200, 0], [400, 0]), way([0, 30], [400, 30]), way([300, 0], [300, 200])];

async function follower(roads = ROADS) {
 const f = new RoadFollower(async () => roads);
 // The first fix only starts the roads loading.
 f.fix(at(0, 0), 90, 0, at(0, 0), 0);
 await new Promise(done => setImmediate(done));
 return f;
}

/** Drives through the fixes, one a second, drawing 20 frames between each; returns every drawn place. */
function drive(f, fixes) {
 let drawn = at(fixes[0].e, fixes[0].n), now = 1000;
 const path = [];
 for (const { e, n, heading, speed = 15 } of fixes) {
  f.fix(at(e, n), heading, speed, drawn, now);
  for (let i = 0; i < 20; i++) {
   now += 50;
   const here = f.step(0.05, speed, now);
   drawn = here ? here.pos : at(e, n);
   path.push({ at: metres(drawn), bearing: here?.bearing, onRoad: !!here });
  }
 }
 return path;
}

test("GPS wander towards a parallel street does not take the car off its road", async () => {
 const wander = [0, 8, -9, 14, 17, 12, -6, 18, 3];
 const path = drive(await follower(), wander.map((n, i) => ({ e: 20 + i * 15, n, heading: 90 + (i % 2 ? 12 : -12) })));
 for (const p of path.slice(20)) assert.ok(Math.abs(p.at[1]) < 0.5, `drawn ${p.at[1]} m off the road`);
});

test("the car carries on across two pieces of road without stopping or going back", async () => {
 const path = drive(await follower(), Array.from({ length: 8 }, (_, i) => ({ e: 140 + i * 15, n: 3, heading: 90 })));
 for (let i = 21; i < path.length; i++) {
  const step = path[i].at[0] - path[i - 1].at[0];
  assert.ok(step > 0.3 && step < 1.5, `step of ${step} m`);
 }
});

test("turning into a side road moves the car onto it", async () => {
 const east = Array.from({ length: 5 }, (_, i) => ({ e: 240 + i * 15, n: 0, heading: 90 }));
 const north = Array.from({ length: 5 }, (_, i) => ({ e: 303, n: 12 + i * 15, heading: 0 }));
 const path = drive(await follower(), [...east, ...north]);
 const end = path.at(-1);
 assert.ok(Math.abs(end.at[0] - 300) < 0.5, `ended ${end.at[0]} m east`);
 assert.ok(Math.abs(end.bearing) < 1 || Math.abs(end.bearing - 360) < 1);
});

test("a parked car does not move with the GPS wander", async () => {
 const f = await follower();
 const moving = Array.from({ length: 4 }, (_, i) => ({ e: 50 + i * 15, n: 4, heading: 90 }));
 const parked = [[105, 12], [90, -15], [110, 20]].map(([e, n]) => ({ e, n, heading: 200, speed: 0 }));
 const path = drive(f, [...moving, ...parked]);
 const stopped = path.slice(-60);
 for (const p of stopped) assert.ok(Math.hypot(p.at[0] - stopped[0].at[0], p.at[1] - stopped[0].at[1]) < 0.5);
});

test("away from any road the car goes where the GPS says", async () => {
 const path = drive(await follower(), Array.from({ length: 4 }, (_, i) => ({ e: 50 + i * 15, n: 100, heading: 90 })));
 assert.ok(path.every(p => !p.onRoad));
});

test("roads that cannot be fetched leave the car on the GPS", async () => {
 const f = new RoadFollower(async () => null);
 const path = drive(f, [{ e: 0, n: 0, heading: 90 }, { e: 15, n: 0, heading: 90 }]);
 assert.ok(path.every(p => !p.onRoad));
});
