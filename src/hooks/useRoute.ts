import { useEffect, useRef, useState } from "react";
import type mapboxgl from "mapbox-gl";
import { getRoute, NormalizedManeuver, type NormalizedRoute } from "../lib/routing";
import type { RoutingProvider } from "../constants";
import { alpha, useTheme } from "@mui/material";
import { LOOK_EVENT, gameLookOn } from "../lib/mapStyle";
import { routeLineMetrics, routeLineProgress, trafficGradient } from "../lib/routeLine";
import type { RouteStretch } from "../lib/routeConditions";

/** How far (metres) the car moves before the driven part of the route line is trimmed again. */
const TRIM_STEP_M = 2;

export function useRoute(mapRef: React.RefObject<mapboxgl.Map | null>) {
 const coordsRef = useRef<[number, number][]>([]);
 const maneuversRef = useRef<NormalizedManeuver[]>([]);
 const [maneuvers, setManeuvers] = useState<NormalizedManeuver[]>([]);
 const drawn = useRef<{ coords: [number, number][]; congestion?: string[]; shown?: number } | null>(null);
 const alternatives = useRef<[number, number][][]>([]);
 const alternativesDirty = useRef(false);
 const metrics = useRef(routeLineMetrics([]));
 const progress = useRef(0);
 /** Metres of the line already driven (as last trimmed), so the trim can be worked out again when the line is redrawn shorter or longer. */
 const trimmedM = useRef(0);
 /** Where the leg to the next stop ends (a vertex of `coords`): the line beyond it is drawn faint and underneath, so where a multi-stop
  * route crosses or runs back over itself, the leg being driven is the one on top. */
 const legEnd = useRef<{ coords: [number, number][]; index: number } | null>(null);
 const conditions = useRef<RouteStretch[]>([]);
 const theme = useTheme();

 useEffect(() => {
  const map = mapRef.current;
  if (!map) return;
  const restore = () => {
   drawAlternatives(alternatives.current);
   if (drawn.current) drawRoute(drawn.current.coords, drawn.current.congestion);
  };
  const restoreWhenReady = () => {
   if (!map.isStyleLoaded()) return;
   if (alternativesDirty.current || (alternatives.current.length && !map.getLayer("route-alternatives"))) drawAlternatives(alternatives.current);
   if (!map.getLayer("route")) restore();
   else if (conditions.current.length && !map.getLayer("route-closure")) drawConditions(conditions.current);
  };
  map.on("style.load", restore);
  map.on("sourcedata", restoreWhenReady);
  // A game look coming on or off changes the route's colour.
  window.addEventListener(LOOK_EVENT, restore);
  if (map.isStyleLoaded()) restore();
  return () => { map.off("style.load", restore); map.off("sourcedata", restoreWhenReady); window.removeEventListener(LOOK_EVENT, restore); };
 }, [mapRef.current, theme.palette.primary.main]);

 async function fetchRoute(origin: [number, number], dest: [number, number], provider: RoutingProvider, stops: [number, number][] = []) {
  applyRoute(await getRoute(origin, dest, provider, stops));
 }
 function applyRoute(result: NormalizedRoute) {
  coordsRef.current = result.coords;
  maneuversRef.current = result.maneuvers;
  setManeuvers(result.maneuvers);
  progress.current = 0;
  trimmedM.current = 0;
  drawRoute(result.coords, result.congestion);
 }
 function refreshTimings(result: NormalizedRoute) {
  const previous = maneuversRef.current;
  if (previous.length !== result.maneuvers.length || previous.some((step, index) => step.begin_shape_index !== result.maneuvers[index].begin_shape_index || step.type !== result.maneuvers[index].type)) return false;
  const updated = previous.map((step, index) => ({ ...step, time: result.maneuvers[index].time }));
  maneuversRef.current = updated;
  setManeuvers(updated);
  return true;
 }
 function drawAlternatives(routes: [number, number][][]) {
  alternatives.current = routes;
  const map = mapRef.current;
  if (!map?.isStyleLoaded()) { alternativesDirty.current = true; return; }
  alternativesDirty.current = false;
  if (!routes.length) {
   for (const name of ["route-alternatives", "route-alternatives-casing"]) if (map.getLayer(name)) map.removeLayer(name);
   if (map.getSource("route-alternatives")) map.removeSource("route-alternatives");
   return;
  }
  const data: GeoJSON.FeatureCollection<GeoJSON.LineString> = { type: "FeatureCollection", features: routes.flatMap((coords, index) => coords.length < 2 ? [] : [{ type: "Feature" as const, properties: { index }, geometry: { type: "LineString" as const, coordinates: coords } }]) };
  // The map is dark at dawn, dusk and night, so the line is pale there. It stays grey, thinner than the chosen route, either way.
  const dark = theme.palette.mode === "dark";
  const color = dark ? "#b7c3d1" : "#6b7480", edge = dark ? "#1f2833" : "#ffffff";
  const source = map.getSource("route-alternatives") as mapboxgl.GeoJSONSource | undefined;
  if (source) {
   source.setData(data);
   map.setPaintProperty("route-alternatives", "line-color", color);
   map.setPaintProperty("route-alternatives-casing", "line-color", edge);
   return;
  }
  map.addSource("route-alternatives", { type: "geojson", data });
  const below = map.getLayer("route-casing") ? "route-casing" : map.getLayer("route") ? "route" : undefined;
  const layer = { type: "line", source: "route-alternatives", slot: "middle", minzoom: 5, layout: { "line-cap": "round", "line-join": "round" } } as const;
  map.addLayer({ ...layer, id: "route-alternatives-casing", paint: { "line-color": edge, "line-width": 14, "line-emissive-strength": 1 } }, below);
  map.addLayer({ ...layer, id: "route-alternatives", paint: { "line-color": color, "line-width": 9, "line-emissive-strength": 1 } }, below);
 }
 /** The alternative route under a tap at this point of the screen, or null. A finger is wide, so near the line will do, but not on the chosen route's line. */
 function alternativeAt({ x, y }: { x: number; y: number }): [number, number][] | null {
  const map = mapRef.current;
  if (!map?.getLayer("route-alternatives")) return null;
  const under = (layer: string, reach: number) => map.getLayer(layer) ? map.queryRenderedFeatures([[x - reach, y - reach], [x + reach, y + reach]], { layers: [layer] }) : [];
  if (under("route", 12).length) return null;
  const hit = under("route-alternatives", 12)[0] ?? under("route-alternatives", 38)[0];
  return hit ? alternatives.current[Number(hit.properties?.index)] ?? null : null;
 }
 function drawRoute(coords: [number, number][], congestion?: string[]) {
  const split = legEnd.current?.coords === coords && legEnd.current.index > 0 && legEnd.current.index < coords.length - 1 ? legEnd.current.index : null;
  const current = split == null ? coords : coords.slice(0, split + 1);
  if (drawn.current?.coords !== coords) {
   drawn.current = { coords, congestion };
   trimmedM.current = 0;
  }
  else drawn.current.congestion = congestion;
  if (metrics.current.meters.length !== current.length || drawn.current.shown !== current.length) {
   drawn.current.shown = current.length;
   metrics.current = routeLineMetrics(current);
   progress.current = routeLineProgress(metrics.current, trimmedM.current);
  }
  const map = mapRef.current;
  if (!map || coords.length < 2) return;
  // A line already on the map is always updated. Mapbox says the style is not loaded whenever any tile or source is (so for a moment
  // after every setData, and much of the time while driving), and skipping the update then left the whole trip's line on the map with
  // the trim worked out for the first leg: half way to the first stop, half of the whole trip looked driven.
  if (!map.getLayer("route") && !map.isStyleLoaded()) return;
  drawLater(map, split == null ? [] : coords.slice(split));
  const data: GeoJSON.Feature<GeoJSON.LineString> = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: current } };
  if (!map.getSource("route")) map.addSource("route", { type: "geojson", data, lineMetrics: true, tolerance: 0 });
  else (map.getSource("route") as mapboxgl.GeoJSONSource).setData(data);
  const total = metrics.current.meters[metrics.current.meters.length - 1];
  // A bright core inside a thick white outline stands out on light and dark maps alike, in any weather.
  // (Pink in Pac-Man mode, where blue is the maze's walls.)
  const core = gameLookOn() ? "#ff3ea5" : theme.palette.mode === "dark" ? "#3d8bff" : "#0b5ce6";
  const width: mapboxgl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 8, 5, 12, 9, 15, 14, 18, 22];
  const casingWidth: mapboxgl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 8, 9, 12, 15, 15, 22, 18, 34];
  const trim = { "line-trim-offset": [0, progress.current] as [number, number], "line-trim-fade-range": [0, total > 0 ? Math.min(0.02, 12 / total) : 0] as [number, number] };
  const paint: mapboxgl.LineLayerSpecification["paint"] = {
   "line-color": core,
   "line-gradient": trafficGradient(metrics.current.projected, drawn.current.congestion, core),
   "line-width": width,
   "line-emissive-strength": 1,
   // The driven part stays visible as a faint trail instead of vanishing.
   "line-trim-color": alpha(core, 0.4),
   ...trim,
  };
  const casing: mapboxgl.LineLayerSpecification["paint"] = {
   "line-color": "#ffffff", "line-width": casingWidth, "line-emissive-strength": 1,
   "line-trim-color": "rgba(0,0,0,0)", ...trim,
  };
  const layout = { "line-cap": "round", "line-join": "round" } as const;
  if (!map.getLayer("route-casing")) map.addLayer({ id: "route-casing", type: "line", source: "route", slot: "middle", minzoom: 5, layout, paint: casing }, map.getLayer("route") ? "route" : undefined);
  else for (const name of Object.keys(casing) as (keyof typeof casing)[]) map.setPaintProperty("route-casing", name, casing[name]);
  if (!map.getLayer("route")) map.addLayer({ id: "route", type: "line", source: "route", slot: "middle", minzoom: 5, layout, paint });
  else for (const name of Object.keys(paint) as (keyof typeof paint)[]) map.setPaintProperty("route", name, paint[name]);
  if (conditions.current.length) drawConditions(conditions.current);
 }
 /** The legs after the next stop: narrower and faint, under the leg being driven, so they read as "later" and never cover it. */
 function drawLater(map: mapboxgl.Map, coords: [number, number][]) {
  const data: GeoJSON.Feature<GeoJSON.LineString> = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords.length >= 2 ? coords : [] } };
  const source = map.getSource("route-later") as mapboxgl.GeoJSONSource | undefined;
  if (source) source.setData(data);
  else map.addSource("route-later", { type: "geojson", data, tolerance: 0 });
  const core = gameLookOn() ? "#ff3ea5" : theme.palette.mode === "dark" ? "#3d8bff" : "#0b5ce6";
  const paint: mapboxgl.LineLayerSpecification["paint"] = {
   "line-color": alpha(core, 0.5),
   "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 12, 5, 15, 8, 18, 12],
   "line-emissive-strength": 1,
  };
  const below = map.getLayer("route-casing") ? "route-casing" : map.getLayer("route") ? "route" : undefined;
  if (!map.getLayer("route-later")) map.addLayer({ id: "route-later", type: "line", source: "route-later", slot: "middle", minzoom: 5, layout: { "line-cap": "round", "line-join": "round" }, paint }, below);
  else map.setPaintProperty("route-later", "line-color", paint["line-color"]!);
 }
 /** Marks where the leg to the next stop ends on `coords` (null: no stop to come), and redraws the line if it is the one on the map. */
 function setLegEnd(coords: [number, number][] | null, index: number | null) {
  const next = coords && index != null ? { coords, index } : null;
  if (legEnd.current?.coords === next?.coords && legEnd.current?.index === next?.index) return;
  legEnd.current = next;
  if (drawn.current) drawRoute(drawn.current.coords, drawn.current.congestion);
 }
 /** Closed and disrupted stretches, painted along the route line itself as a car's own navigation does. */
 function drawConditions(stretches: RouteStretch[]) {
  conditions.current = stretches;
  const map = mapRef.current;
  // They sit on top of the route line, so they wait for it. (Not for the whole style: see drawRoute.)
  if (!map?.getLayer("route")) return;
  const data: GeoJSON.FeatureCollection<GeoJSON.LineString> = { type: "FeatureCollection", features: stretches.filter(item => item.coords.length >= 2).map(item => ({ type: "Feature", properties: { kind: item.kind }, geometry: { type: "LineString", coordinates: item.coords } })) };
  const source = map.getSource("route-conditions") as mapboxgl.GeoJSONSource | undefined;
  if (source) source.setData(data);
  else map.addSource("route-conditions", { type: "geojson", data, tolerance: 0 });
  const width: mapboxgl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 8, 5, 12, 9, 15, 14, 18, 22];
  const base = { type: "line", source: "route-conditions", slot: "middle", minzoom: 5 } as const;
  const only = (kind: RouteStretch["kind"]): mapboxgl.ExpressionSpecification => ["==", ["get", "kind"], kind];
  // Amber dashes for works and incidents; solid red with white dashes for a closure.
  if (!map.getLayer("route-incident")) map.addLayer({ ...base, id: "route-incident", filter: only("incident"), paint: { "line-color": "#ffa000", "line-width": width, "line-dasharray": [1, 0.8], "line-emissive-strength": 1 } });
  if (!map.getLayer("route-closure")) map.addLayer({ ...base, id: "route-closure", filter: only("closure"), paint: { "line-color": "#d32f2f", "line-width": width, "line-emissive-strength": 1 } });
  if (!map.getLayer("route-closure-dash")) map.addLayer({ ...base, id: "route-closure-dash", filter: only("closure"), paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.5, 15, 4, 18, 6], "line-dasharray": [2, 2], "line-emissive-strength": 1 } });
 }
 function clearRoute() {
  drawAlternatives([]);
  conditions.current = [];
  coordsRef.current = [];
  maneuversRef.current = [];
  drawn.current = null;
  metrics.current = routeLineMetrics([]);
  progress.current = 0;
  trimmedM.current = 0;
  legEnd.current = null;
  setManeuvers([]);
  const map = mapRef.current;
  if (!map) return;
  for (const name of ["route-closure-dash", "route-closure", "route-incident"]) if (map.getLayer(name)) map.removeLayer(name);
  if (map.getSource("route-conditions")) map.removeSource("route-conditions");
  if (map.getLayer("route")) map.removeLayer("route");
  if (map.getLayer("route-casing")) map.removeLayer("route-casing");
  if (map.getSource("route")) map.removeSource("route");
  if (map.getLayer("route-later")) map.removeLayer("route-later");
  if (map.getSource("route-later")) map.removeSource("route-later");
 }
 function trimRouteByDistance(distanceM: number) {
  // The distance is along the route being driven. While another one is on the map (a stop being previewed) it means nothing there.
  if (drawn.current?.coords !== coordsRef.current) return;
  // In whole steps of TRIM_STEP_M, not every frame: each change of a paint property makes Mapbox re-evaluate every layer of the
  // style, which took about 7% of the car computer's time while driving. The trimmed end is under the car, which is longer than a step.
  trimmedM.current = Math.floor(distanceM / TRIM_STEP_M) * TRIM_STEP_M;
  const next = routeLineProgress(metrics.current, trimmedM.current);
  if (next === progress.current) return;
  progress.current = next;
  const map = mapRef.current;
  if (map?.getLayer("route")) map.setPaintProperty("route", "line-trim-offset", [0, next]);
  if (map?.getLayer("route-casing")) map.setPaintProperty("route-casing", "line-trim-offset", [0, next]);
 }
 /** The route line on the map now (a preview or the active route), or null. */
 const drawnCoords = (): [number, number][] | null => drawn.current?.coords ?? null;
 return { coordsRef, maneuversRef, maneuvers, fetchRoute, applyRoute, refreshTimings, drawRoute, drawAlternatives, alternativeAt, drawConditions, clearRoute, trimRouteByDistance, drawnCoords, setLegEnd };
}
