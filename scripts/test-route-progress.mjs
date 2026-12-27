import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// useRoute listens for the game look changing on the window.
globalThis.window ??= new EventTarget();
function load(name, routing = {}, overrides = {}) {
 const path = name.endsWith(".ts") ? name : fileURLToPath(new URL(`../src/hooks/${name}.ts`, import.meta.url));
 const source = readFileSync(path, "utf8");
 const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText;
 const module = { exports: {} };
 new Function("require", "module", "exports", compiled)(name => overrides[name] ?? (name === "../lib/routing" ? routing : name.startsWith(".") ? load(resolve(dirname(path), name + ".ts"), routing, overrides) : require(name)), module, module.exports);
 return module.exports;
}
function mount(callback) {
 let value;
 function Probe() { value = callback(); return null; }
 renderToStaticMarkup(React.createElement(Probe));
 return value;
}
const coords = [[172, -43], [172.02, -43]];

test("passed route fades while the remaining line starts between vertices", () => {
 const sources = new Map(), layers = new Map();
 let uploads = 0;
 const map = {
  isStyleLoaded: () => true,
  getSource: id => sources.get(id), getLayer: id => layers.get(id),
  addSource: (id, source) => sources.set(id, { ...source, setData(data) { uploads++; this.data = data; } }),
  addLayer: layer => layers.set(layer.id, layer),
  setPaintProperty: (id, key, value) => { layers.get(id).paint[key] = value; },
  removeLayer: id => layers.delete(id), removeSource: id => sources.delete(id),
 };
 const { useRoute } = load("useRoute");
 const route = mount(() => useRoute({ current: map }));
 route.applyRoute({ coords, maneuvers: [] });
 route.trimRouteByDistance(500);
 const progress = layers.get("route").paint["line-trim-offset"][1];
 assert.ok(progress > 0 && progress < 1);
 assert.deepEqual(sources.get("route").data.geometry.coordinates, coords);
 // The driven part stays as a faint trail rather than vanishing.
 assert.match(layers.get("route").paint["line-trim-color"], /0\.4\)/);
 assert.ok(layers.get("route").paint["line-trim-fade-range"][1] > 0);
 const { validate: validateStyle } = require("mapbox-gl/dist/style-spec/index.cjs");
 assert.deepEqual(validateStyle({ version: 8, sources: { route: { type: "geojson", data: sources.get("route").data, lineMetrics: true } }, layers: [layers.get("route")] }), []);
 assert.equal(uploads, 0, "progress must not re-upload route geometry");
 layers.clear(); sources.clear();
 route.drawRoute(coords);
 assert.equal(layers.get("route").paint["line-trim-offset"][1], progress, "style restoration retains progress");
 route.trimRouteByDistance(10000);
 assert.deepEqual(layers.get("route").paint["line-trim-offset"], [0, 1]);
 route.clearRoute();
 assert.equal(sources.size, 0);
});

test("native progress handles variable latitude and repeated vertices; traffic uses projected positions", () => {
 const { routeLineMetrics, routeLineProgress, trafficGradient } = load(fileURLToPath(new URL("../src/lib/routeLine.ts", import.meta.url)));
 const metrics = routeLineMetrics([[172, -40], [172, -40], [172, -41], [172, -45]]);
 assert.equal(routeLineProgress(metrics, 0), 0);
 assert.equal(routeLineProgress(metrics, Infinity), 1);
 assert.ok(Math.abs(routeLineProgress(metrics, metrics.meters[2]) - metrics.projected[2] / metrics.projected[3]) < 1e-10);
 assert.equal(routeLineProgress(routeLineMetrics([[172, -43], [172, -43]]), 10), 0);
 const gradient = trafficGradient([0, 1, 2, 3, 4], ["low", "moderate", "heavy", "unknown"], "#123456");
 assert.deepEqual(gradient, ["step", ["line-progress"], "#123456", .25, "#f59e0b", .5, "#ef4444", .75, "#123456"]);
 assert.equal(trafficGradient([0, 1], undefined, "#123456"), "#123456");
});

test("alternative routes draw behind the selected route and clear when navigation starts", () => {
 const sources = new Map(), layers = new Map(), order = [];
 const map = {
  isStyleLoaded: () => true,
  getSource: id => sources.get(id), getLayer: id => layers.get(id),
  addSource: (id, source) => sources.set(id, { ...source, setData(data) { this.data = data; } }),
  addLayer: (layer, before) => { layers.set(layer.id, layer); order.push([layer.id, before]); },
  setPaintProperty: (id, key, value) => { layers.get(id).paint[key] = value; },
  removeLayer: id => layers.delete(id), removeSource: id => sources.delete(id),
 };
 const route = mount(() => load("useRoute").useRoute({ current: map }));
 const alternate = [[172,-43], [172.01,-43.01], [172.02,-43]];
 route.drawRoute(coords);
 route.drawAlternatives([alternate]);
 // Behind the selected route's casing, which itself sits under the route line.
 assert.deepEqual(order.at(-1), ["route-alternatives", "route-casing"]);
 assert.equal(layers.get("route-alternatives").paint["line-color"], "#6b7480");
 assert.ok(order.findIndex(([id]) => id === "route-alternatives-casing") < order.findIndex(([id]) => id === "route-alternatives"), "its edge is under it");
 assert.deepEqual(sources.get("route-alternatives").data.features[0].geometry.coordinates, alternate);
 route.drawAlternatives([]);
 assert.equal(layers.has("route-alternatives"), false);
 assert.equal(layers.has("route-alternatives-casing"), false);
 assert.equal(sources.has("route-alternatives"), false);
 assert.ok(layers.has("route"));
});

test("on the dark map the other route is a pale line, and a tap on or near it finds it, but not one on the chosen route", () => {
 const sources = new Map(), layers = new Map();
 let hits = {};
 const map = {
  isStyleLoaded: () => true,
  getSource: id => sources.get(id), getLayer: id => layers.get(id),
  addSource: (id, source) => sources.set(id, { ...source, setData(data) { this.data = data; } }),
  addLayer: layer => layers.set(layer.id, layer),
  setPaintProperty: (id, key, value) => { layers.get(id).paint[key] = value; },
  removeLayer: id => layers.delete(id), removeSource: id => sources.delete(id),
  queryRenderedFeatures: ([[left], [right]], { layers: [id] }) => (right - left) / 2 >= (hits[id] ?? Infinity) ? [{ properties: sources.get(id).data.features?.at(-1).properties ?? {} }] : [],
 };
 const { useRoute } = load("useRoute", {}, { "@mui/material": { useTheme: () => ({ palette: { mode: "dark", primary: { main: "#123456" } } }), alpha: require("@mui/material").alpha } });
 const route = mount(() => useRoute({ current: map }));
 const one = [[172,-43], [172.01,-43.01], [172.02,-43]], two = [[172,-43], [172.01,-42.99], [172.02,-43]];
 route.drawRoute(coords);
 route.drawAlternatives([one, two]);
 const [red, green, blue] = layers.get("route-alternatives").paint["line-color"].match(/[0-9a-f]{2}/g).map(part => parseInt(part, 16));
 assert.ok(Math.min(red, green, blue) > 0xa0, "pale enough to follow on a dark map");
 assert.equal(route.alternativeAt({ x: 500, y: 500 }), null);
 hits = { "route-alternatives": 30 };
 assert.equal(route.alternativeAt({ x: 500, y: 500 }), two, "a finger's width off still counts");
 hits = { "route-alternatives": 5, route: 5 };
 assert.equal(route.alternativeAt({ x: 500, y: 500 }), null, "where both run together the tap is on the chosen one");
});

test("style reload restores route and traffic after terrain finishes loading, with listener cleanup", () => {
 const effects = [], listeners = new Map(), sources = new Map(), layers = new Map();
 let ready = true;
 const map = {
  isStyleLoaded: () => ready,
  getSource: id => sources.get(id), getLayer: id => layers.get(id),
  addSource: (id, value) => sources.set(id, { ...value, setData(data) { this.data = data; } }),
  addLayer: layer => layers.set(layer.id, layer),
  setPaintProperty: (id, key, value) => { layers.get(id).paint[key] = value; },
  on: (name, cb) => listeners.set(name, cb), off: name => listeners.delete(name),
 };
 const { useRoute } = load("useRoute", {}, {
  react: { useRef: current => ({ current }), useState: initial => [initial, () => {}], useEffect: effect => effects.push(effect) },
  "@mui/material": { useTheme: () => ({ palette: { primary: { main: "#123456" } } }), alpha: require("@mui/material").alpha },
 });
 const route = useRoute({ current: map });
 const cleanups = effects.map(effect => effect());
 route.applyRoute({ coords: [...coords, [172.03,-43]], maneuvers: [], congestion: ["low", "heavy"] });
 route.trimRouteByDistance(500);
 const before = structuredClone(layers.get("route").paint);
 const { validate } = require("mapbox-gl/dist/style-spec/index.cjs");
 assert.deepEqual(validate({ version: 8, sources: { route: { type: "geojson", data: sources.get("route").data, lineMetrics: true } }, layers: [layers.get("route")] }), []);
 ready = false; layers.clear(); sources.clear(); listeners.get("style.load")();
 assert.equal(layers.size, 0);
 ready = true; listeners.get("sourcedata")();
 assert.deepEqual(layers.get("route").paint, before);
 cleanups.forEach(cleanup => cleanup());
 assert.equal(listeners.size, 0);
});

test("alternative route restores after a loading delay", () => {
 const effects = [], listeners = new Map(), sources = new Map(), layers = new Map(); let ready = true;
 const map = { isStyleLoaded: () => ready, getSource: id => sources.get(id), getLayer: id => layers.get(id), addSource: (id, source) => sources.set(id, { ...source, setData(data) { this.data = data; } }), addLayer: layer => layers.set(layer.id, layer), setPaintProperty: (id,key,value) => { layers.get(id).paint[key] = value; }, removeLayer: id => layers.delete(id), removeSource: id => sources.delete(id), on: (name, fn) => listeners.set(name,fn), off: name => listeners.delete(name) };
 const { useRoute } = load("useRoute", {}, { react: { useRef: current => ({ current }), useState: initial => [initial, () => {}], useEffect: fn => effects.push(fn) }, "@mui/material": { useTheme: () => ({ palette: { primary: { main: "#123456" } } }), alpha: require("@mui/material").alpha } });
 const route = useRoute({ current: map }); const cleanup = effects.map(fn => fn());
 route.drawRoute(coords); ready = false; route.drawAlternatives([coords]); assert.equal(layers.has("route-alternatives"), false);
 ready = true; listeners.get("sourcedata")(); assert.equal(layers.has("route-alternatives"), true);
 cleanup.forEach(fn => fn());
});

// As Mapbox does it: any setData (or a tile still loading) means the style is "not loaded" until the worker answers.
function busyMap() {
 const sources = new Map(), layers = new Map();
 let loading = false;
 return {
  layers, settle: () => { loading = false; },
  isStyleLoaded: () => !loading,
  getSource: id => sources.get(id), getLayer: id => layers.get(id),
  addSource: (id, source) => { loading = true; sources.set(id, { ...source, setData(data) { loading = true; this.data = data; } }); },
  addLayer: layer => layers.set(layer.id, layer),
  setPaintProperty: (id, key, value) => { layers.get(id).paint[key] = value; },
  removeLayer: id => layers.delete(id), removeSource: id => sources.delete(id),
  points: id => sources.get(id)?.data.geometry.coordinates.length,
  trimmed: () => layers.get("route").paint["line-trim-offset"][1],
 };
}
const trip = Array.from({ length: 101 }, (_, i) => [172 + i * 0.001, -43]);

test("with stops ahead, the driven part is where the car is even when the line was marked while the map was busy", () => {
 const map = busyMap();
 const route = mount(() => load("useRoute").useRoute({ current: map }));
 // As in the app: the route is applied, and the leg to the first stop (a tenth of the trip) is marked straight afterwards.
 route.applyRoute({ coords: trip, maneuvers: [] });
 route.setLegEnd(trip, 10);
 const leg = 10 * 0.001 * 111195 * Math.cos(43 * Math.PI / 180);
 route.trimRouteByDistance(leg / 2);
 assert.equal(map.points("route"), 11, "the line on the map is the leg the trim is worked out for");
 assert.equal(map.points("route-later"), 91);
 assert.ok(Math.abs(map.trimmed() - 0.5) < 0.01);
 // Reaching the stop hands over to the next leg, busy or not, with the driven part where it was.
 route.trimRouteByDistance(leg);
 route.setLegEnd(trip, 50);
 assert.equal(map.points("route"), 51);
 assert.ok(Math.abs(map.trimmed() - 0.2) < 0.01);
});

test("previewing another stop does not mark the preview as driven, nor does starting it", () => {
 const map = busyMap();
 const route = mount(() => load("useRoute").useRoute({ current: map }));
 route.applyRoute({ coords: trip, maneuvers: [] });
 route.trimRouteByDistance(4000);
 assert.ok(map.trimmed() > 0.4);
 const next = trip.slice(50).map(([lng, lat]) => [lng, lat]);
 route.drawRoute(next);
 route.trimRouteByDistance(4000);
 assert.equal(map.trimmed(), 0, "the distance driven belongs to the old route");
 route.applyRoute({ coords: next, maneuvers: [] });
 route.setLegEnd(next, 20);
 assert.equal(map.trimmed(), 0);
 // Cancelled instead, the old line comes back with its driven part.
 route.applyRoute({ coords: trip, maneuvers: [] });
 route.trimRouteByDistance(4000);
 assert.ok(map.trimmed() > 0.4);
});

test("traffic timing refresh preserves progress and rejects mismatched manoeuvres", () => {
 const { useRoute } = load("useRoute");
 const map = { isStyleLoaded: () => false, getLayer: () => undefined };
 const route = mount(() => useRoute({ current: map }));
 const step = { type: "turn", begin_shape_index: 0, time: 10, length: 1, instruction: "Turn" };
 route.applyRoute({ coords, maneuvers: [step] });
 assert.equal(route.refreshTimings({ coords, maneuvers: [{ ...step, time: 25 }] }), true);
 assert.equal(route.maneuversRef.current[0].time, 25);
 assert.equal(route.coordsRef.current, coords);
 assert.equal(route.refreshTimings({ coords, maneuvers: [{ ...step, begin_shape_index: 1, time: 50 }] }), false);
 assert.equal(route.maneuversRef.current[0].time, 25);
});

test("destination highlight only selects a containing footprint, excluding courtyard holes", () => {
 const { containsDestination } = load("useDestinationHighlight");
 const polygon = { type: "Polygon", coordinates: [[[0,0],[4,0],[4,4],[0,4],[0,0]], [[1,1],[2,1],[2,2],[1,2],[1,1]]] };
 assert.equal(containsDestination(polygon, [3,3]), true);
 assert.equal(containsDestination(polygon, [1.5,1.5]), false);
 assert.equal(containsDestination(polygon, [5,3]), false);
 assert.equal(containsDestination({ type: "MultiPolygon", coordinates: [polygon.coordinates] }, [3,3]), true);
});

test("on-course mid-segment GPS does not reroute; a moving deviation does, with cooldown", async () => {
 let reroutes = 0;
 const { useNavigation } = load("useNavigation");
 const nav = mount(() => useNavigation({ current: null }, { current: [] }, { current: coords }, { current: 0 }, () => reroutes++));
 await nav.onPositionUpdate([172.01, -43], 90, 10, "mapbox");
 assert.equal(reroutes, 0);
 await nav.onPositionUpdate([172.01, -43.001], 90, 0, "mapbox");
 assert.equal(reroutes, 0);
 await nav.onPositionUpdate([172.01, -43.001], 90, 10, "mapbox");
 assert.equal(reroutes, 1);
 await nav.onPositionUpdate([172.01, -43.002], 90, 10, "mapbox");
 assert.equal(reroutes, 1);
});

test("the wait between reroutes runs from when the new route arrives, not from when it was asked for", async () => {
 const realNow = Date.now; let now = realNow(); Date.now = () => now;
 try {
  let reroutes = 0, arrive;
  const { useNavigation } = load("useNavigation");
  const nav = mount(() => useNavigation({ current: null }, { current: [] }, { current: coords }, { current: 0 }, () => { reroutes++; return new Promise(resolve => { arrive = resolve; }); }));
  const offRoute = () => nav.onPositionUpdate([172.01, -43.002], 90, 10, "mapbox");
  await offRoute();
  assert.equal(reroutes, 1);
  now += 9000; arrive(); await new Promise(resolve => setImmediate(resolve));
  now += 1000; await offRoute();
  assert.equal(reroutes, 1, "a slow request used up the whole wait, so the next fix rerouted again");
  now += 8000; await offRoute();
  assert.equal(reroutes, 2);
 } finally { Date.now = realNow; }
});

test("a car that turned round asks for a new route while it drives, not while it is parked", async () => {
 const realNow = Date.now; let now = realNow(); Date.now = () => now;
 try {
  let reroutes = 0;
  const { useNavigation } = load("useNavigation");
  const nav = mount(() => useNavigation({ current: null }, { current: [] }, { current: coords }, { current: 0 }, () => { reroutes++; }));
  for (let i = 0; i < 4; i++) { now += 1000; await nav.onPositionUpdate([172.01 - i * 0.0001, -43], 270, 10, "mapbox"); }
  assert.equal(reroutes, 1);
  for (let i = 0; i < 60; i++) { now += 1000; await nav.onPositionUpdate([172.0096, -43], 270, 0, "mapbox"); }
  assert.equal(reroutes, 1);
 } finally { Date.now = realNow; }
});

test("driving past the turning to a stop asks for a new route, although the car is on the later part of this one", async () => {
 // East, 200 m up a side street to the stop, back down, and on east.
 const place = (east, north) => [172 + east / (111195 * Math.cos(43 * Math.PI / 180)), -43 + north / 111195];
 const between = (a, b) => Array.from({ length: 20 }, (_, i) => place(a[0] + (b[0] - a[0]) * i / 20, a[1] + (b[1] - a[1]) * i / 20));
 const route = [...between([0, 0], [400, 0]), ...between([400, 0], [400, 200]), ...between([400, 200], [400, 0]), ...between([400, 0], [1200, 0]), place(1200, 0)];
 let reroutes = 0;
 const { useNavigation } = load("useNavigation");
 const nav = mount(() => useNavigation({ current: null }, { current: [] }, { current: route }, { current: 0 }, () => { reroutes++; }, () => ({ legEnd: 40 })));
 for (let east = 300; east <= 430; east += 14) await nav.onPositionUpdate(place(east, 0), 90, 14, "mapbox");
 assert.equal(reroutes, 0, "still beside the turning");
 for (let east = 440; east <= 520; east += 14) await nav.onPositionUpdate(place(east, 0), 90, 14, "mapbox");
 assert.equal(reroutes, 1);
});

test("failed route requests preserve the existing route", async () => {
 const { useRoute } = load("useRoute", { getRoute: async () => { throw new Error("offline"); } });
 const route = mount(() => useRoute({ current: { isStyleLoaded: () => false, getLayer: () => undefined } }));
 route.applyRoute({ coords, maneuvers: [] });
 await assert.rejects(route.fetchRoute(coords[0], coords[1], "mapbox"), /offline/);
 assert.equal(route.coordsRef.current, coords);
});

test("route sampling keeps ends and bounds the point count for URL-based searches", () => {
 const { sampleRoute } = load(fileURLToPath(new URL("../src/lib/routeLine.ts", import.meta.url)));
 const long = Array.from({ length: 2104 }, (_, i) => [172 + i * 0.0004, -43 - i * 0.0006]);
 const sampled = sampleRoute(long, 150);
 assert.ok(sampled.length <= 150 && sampled.length > 100);
 assert.deepEqual(sampled[0], long[0]);
 assert.deepEqual(sampled[sampled.length - 1], long[long.length - 1]);
 const short = [[172, -43], [172.1, -43.1]];
 assert.equal(sampleRoute(short, 150), short);
 assert.deepEqual(sampleRoute([[172, -43], [172, -43], [172, -43]], 2), [[172, -43], [172, -43]]);
});

test("look-ahead camera zooms out with speed, in for turns, and glides between values", () => {
 const { lookAheadCamera, smoothToward, isSignificantTurn, turnProximity } = load(fileURLToPath(new URL("../src/lib/cameraLookAhead.ts", import.meta.url)));
 const city = lookAheadCamera({ speedMs: 13.9, distanceToNextM: 1000 });
 const motorway = lookAheadCamera({ speedMs: 28, distanceToNextM: 5000 });
 const crawl = lookAheadCamera({ speedMs: 1, distanceToNextM: null });
 assert.ok(Math.abs(city.zoom - 16.5) < 0.05, "50 km/h keeps the usual zoom");
 assert.ok(motorway.zoom < city.zoom - 0.8, "motorway speed zooms out");
 assert.ok(crawl.zoom > city.zoom, "slow traffic zooms in");
 assert.ok(motorway.pitch > city.pitch, "tilts further at speed");
 const turn = lookAheadCamera({ speedMs: 13.9, distanceToNextM: 60 });
 assert.ok(turn.zoom > city.zoom + 0.3 && turn.zoom <= 17.6, "close turns zoom in, capped");
 assert.equal(lookAheadCamera({ speedMs: 13.9, distanceToNextM: 60, significantTurn: false }).zoom, city.zoom, "straight-on steps do not zoom");
 assert.equal(turnProximity(200, 13.9), 0, "at 50 km/h the camera waits until about 9 s before the turn");
 assert.ok(turnProximity(200, 28) > 0, "and starts earlier at motorway speed");
 assert.equal(isSignificantTurn({ type: "turn", modifier: "left" }), true);
 assert.equal(isSignificantTurn({ type: "continue", modifier: "straight" }), false);
 assert.equal(isSignificantTurn({ type: "new name", modifier: "straight" }), false);
 assert.equal(isSignificantTurn({ type: "roundabout", modifier: "straight" }), true);
 assert.equal(isSignificantTurn(undefined), false);
 assert.ok(turn.pitch < city.pitch, "flattens for the junction");
 assert.equal(lookAheadCamera({ speedMs: 13.9, distanceToNextM: 400 }).zoom, city.zoom);
 assert.ok(lookAheadCamera({ speedMs: NaN, distanceToNextM: NaN }).zoom > 0);
 assert.equal(smoothToward(10, 20, 0, 1000), 10);
 assert.ok(smoothToward(10, 20, 1000, 1000) > 16 && smoothToward(10, 20, 1000, 1000) < 17);
});

test("the car keeps the same on-screen size at every zoom", () => {
 const { puckModelScale } = load(fileURLToPath(new URL("../src/lib/cameraLookAhead.ts", import.meta.url)));
 const pixels = zoom => puckModelScale(zoom) * Math.pow(2, zoom); // on-screen size is world size x 2^zoom
 assert.equal(puckModelScale(16.5), 3.3, "base size at the normal follow zoom");
 for (const zoom of [14, 15.3, 16, 16.5, 17.06, 17.4, 18]) assert.ok(Math.abs(pixels(zoom) / pixels(16.5) - 1) < 1e-9, "same size at zoom " + zoom);
 assert.ok(pixels(1) < pixels(16.5) * 0.1 && pixels(25) > pixels(16.5) * 5, "stops compensating at extreme zooms");
});

test("reaching a maneuver publishes the next maneuver's distance, never 0 m next to the new instruction", async () => {
 const log = []; let hooks = 0;
 const names = ["step", "instruction", "distance", "time"];
 const react = { useRef: current => ({ current }), useState: initial => { const name = names[hooks++ % names.length]; return [initial, value => log.push([name, value])]; }, useEffect() {}, useCallback: fn => fn };
 const line = [0, 1, 2, 3, 4].map(i => [172 + i * 0.001, -43]);
 const maneuvers = [
  { begin_shape_index: 0, instruction: "Head east", length: 0.2, time: 20, type: "depart" },
  { begin_shape_index: 2, instruction: "Turn left onto A Street", length: 0.2, time: 20, type: "turn" },
  { begin_shape_index: 4, instruction: "Turn right onto B Street", length: 0.2, time: 20, type: "turn" },
 ];
 const { useNavigation } = load("useNavigation", {}, { react });
 const nav = useNavigation({ current: null }, { current: maneuvers }, { current: line }, { current: 0 });
 await nav.onPositionUpdate(line[2], 90, 10, "mapbox");
 const last = name => log.filter(([key]) => key === name).at(-1)?.[1];
 assert.equal(last("step"), 1);
 assert.equal(last("instruction"), "Turn left onto A Street");
 const expected = 2 * 0.001 * 111320 * Math.cos(43 * Math.PI / 180);
 assert.ok(Math.abs(last("distance") - expected) < 2, `distance ${last("distance")} should be about ${expected.toFixed(0)} m`);
 assert.ok(log.filter(([key]) => key === "distance").every(([, value]) => value > 50), "no 0 m flash was published");
 // Skipping past two maneuvers in one update lands on the last one, with its own distance.
 const jump = [];
 hooks = 0; log.length = 0;
 const skipper = useNavigation({ current: null }, { current: maneuvers }, { current: line }, { current: 0 });
 await skipper.onPositionUpdate(line[4], 90, 10, "mapbox");
 assert.equal(last("step"), 2);
 assert.equal(last("instruction"), "Turn right onto B Street");
});

// ── Guidance from each fix ──────────────────────────────────────────────────
const EAST_M = 111195 * Math.cos(43 * Math.PI / 180);
const place = (east, north = 0) => [172 + east / EAST_M, -43 + north / 111195];
const at = (index, instruction, type = "turn") => ({ begin_shape_index: index, instruction, length: 0.4, time: 30, type });
/** The hook with the clock in hand, and what it has set last. */
function navigate(route, maneuvers, { onOffRoute, bounds, routing } = {}) {
 const realNow = Date.now; let now = realNow(); Date.now = () => now;
 const names = ["step", "instruction", "distance", "time", "rerouteFailed"], shown = {}, steps = [], listeners = {}, effects = [];
 let hooks = 0;
 const react = { useRef: current => ({ current }), useState: initial => { const name = names[hooks++]; shown[name] = initial; return [initial, value => { shown[name] = value; if (name === "step") steps.push(value); }]; }, useEffect: effect => effects.push(effect) };
 const { useNavigation } = load("useNavigation", routing, { react });
 const nav = useNavigation({ current: null }, { current: maneuvers }, { current: route }, { current: 0 }, onOffRoute, bounds);
 const add = globalThis.window.addEventListener; globalThis.window.addEventListener = (name, listener) => { listeners[name] = listener; };
 effects.forEach(effect => effect()); globalThis.window.addEventListener = add;
 return { shown, steps, nav, online: () => listeners.online(), wait: ms => { now += ms; }, done: () => { Date.now = realNow; },
  fix: async (pos, bearing, speed, trusted) => { now += 1000; void nav.onPositionUpdate(pos, bearing, speed, "mapbox", trusted); await new Promise(resolve => setImmediate(resolve)); } };
}

test("guidance counts down and moves on with every fix although the network never answers, and without running behind the car", async () => {
 // 400 m east, left, 400 m north. The first leg is one segment, as on a straight road.
 const drive = navigate([place(0), place(400), place(400, 400)], [at(0, "Head east", "depart"), at(1, "Turn left"), at(2, "Arrive", "arrive")], { routing: { snapToRoad: () => new Promise(() => {}) } });
 try {
  for (let east = 0; east < 390; east += 14) {
   await drive.fix(place(east), 90, 14);
   assert.ok(Math.abs(drive.shown.distance - (400 - east)) < 1.5, `${drive.shown.distance.toFixed(0)} m shown ${400 - east} m before the turn`);
   assert.equal(drive.shown.step, 0, "the turn stays up until the car is at it");
  }
  await drive.fix(place(400, 6), 0, 8);
  assert.equal(drive.shown.step, 1);
  assert.equal(drive.shown.instruction, "Turn left");
  for (let north = 20; north <= 400; north += 14) await drive.fix(place(400, north), 0, 14);
  await drive.fix(place(400, 400), 0, 2);
  assert.equal(drive.shown.step, 2, "and it gets to the end");
 } finally { drive.done(); }
});

test("a roundabout stays on the card while the car is in it, and the next turn takes over as it leaves", async () => {
 const drive = navigate([place(0), place(200), place(600)], [at(0, "Head east", "depart"), at(1, "Take the 2nd exit", "roundabout"), at(2, "Arrive", "arrive")]);
 try {
  for (let east = 150; east <= 222; east += 8) await drive.fix(place(east), 90, 8);
  assert.equal(drive.shown.step, 0);
  assert.equal(drive.shown.distance, 0);
  await drive.fix(place(230), 90, 8);
  assert.equal(drive.shown.step, 1);
  assert.ok(Math.abs(drive.shown.distance - 370) < 3);
 } finally { drive.done(); }
});

test("GPS noise does not move the countdown while standing at the lights, nor make it go up while driving", async () => {
 const drive = navigate([place(0), place(400), place(400, 400)], [at(0, "Head east", "depart"), at(1, "Turn left"), at(2, "Arrive", "arrive")]);
 const noise = [4, -7, 9, -3, 6, -9, 2, 8, -5, 0];
 try {
  let last = Infinity;
  for (let i = 0; i < 27; i++) {
   await drive.fix(place(i * 14 + noise[i % 10], noise[(i + 3) % 10]), 90, 14);
   assert.ok(drive.shown.distance <= last, "never goes up"); last = drive.shown.distance;
  }
  const waiting = drive.shown.distance;
  assert.ok(waiting > 20 && waiting < 50, `${waiting}`);
  for (let i = 0; i < 40; i++) await drive.fix(place(26 * 14 + noise[i % 10] * 1.5, noise[(i + 3) % 10]), 90, 0.2);
  assert.equal(drive.shown.distance, waiting);
  assert.equal(drive.shown.step, 0);
 } finally { drive.done(); }
});

test("one stray fix that fits a later part of the route does not skip the turns before it", async () => {
 // East, a short way north, and back west 40 m from the way out.
 const route = [place(0), place(600), place(600, 40), place(0, 40)];
 const drive = navigate(route, [at(0, "Head east", "depart"), at(1, "Turn left"), at(2, "Turn left again"), at(3, "Arrive", "arrive")]);
 try {
  for (let east = 250; east <= 350; east += 2.5) await drive.fix(place(east, east === 300 ? 85 : 0), 90, 2.5);
  assert.deepEqual(drive.steps, []);
  assert.ok(Math.abs(drive.shown.distance - 250) < 5);
 } finally { drive.done(); }
});

test("a car held up in a tunnel gets back the turn the estimate had driven past", async () => {
 let from;
 const drive = navigate([place(0), place(1000), place(1000, 400)], [at(0, "Head east", "depart"), at(1, "Turn left"), at(2, "Arrive", "arrive")], { bounds: () => ({ from }) });
 try {
  await drive.fix(place(500), 90, 20);
  for (let on = 520; on < 1100; on += 20) await drive.fix(on < 1000 ? place(on) : place(1000, on - 1000), on < 1000 ? 90 : 0, 20, true);
  assert.equal(drive.shown.step, 1);
  from = 0;
  await drive.fix(place(800), 90, 5);
  from = undefined;
  assert.equal(drive.shown.step, 0);
  assert.equal(drive.shown.instruction, "Head east");
  assert.ok(Math.abs(drive.shown.distance - 200) < 2);
 } finally { drive.done(); }
});

test("with no signal the tries at a new route get further apart, only the first is news, and coverage coming back tries at once", async () => {
 let now = 0; const tries = []; let answer = false;
 const drive = navigate([place(0), place(2000)], [at(0, "Head east", "depart"), at(1, "Arrive", "arrive")], { onOffRoute: async ({ first }) => { tries.push([now, first]); return answer; } });
 const away = async seconds => { for (let i = 0; i < seconds; i++) { now++; await drive.fix(place(500, 300), 0, 10); } };
 try {
  await away(200);
  assert.deepEqual(tries.map(([, first]) => first), [true, false, false, false, false, false]);
  assert.deepEqual(tries.slice(1).map(([time], i) => time - tries[i][0]), [9, 21, 41, 61, 61]);
  assert.equal(drive.shown.rerouteFailed, true);
  answer = true; tries.length = 0;
  drive.online(); await away(1);
  assert.equal(tries.length, 1);
  assert.equal(drive.shown.rerouteFailed, false);
  // Back on the route, and off it again: that is news once more.
  for (let i = 0; i < 10; i++) await drive.fix(place(500 + i * 10), 90, 10);
  await away(1);
  assert.equal(tries.at(-1)[1], true);
 } finally { drive.done(); }
});
