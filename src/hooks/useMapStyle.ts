import { useEffect, useRef } from "react";
import type mapboxgl from "mapbox-gl";
import { setStyleSettings } from "../lib/basemapSettings";
import type { MapLook } from "../lib/mapLooks";
import { LOOK_STYLES, lookStyle } from "../looks/styles";
import { MAP_SOURCE_EVENT, offlineMapShown } from "../lib/mapSource";
import { LIGHTS_EVENT, LOOK_EVENT, applyMapAppearance, setMapLook, showGlobeLayers, type Lighting, type TimeOfDay, type WeatherAppearance } from "../lib/mapStyle";
import { useThemeMode } from "../ThemeContext";
import type { AmbientWeather } from "../lib/ambientTheme";

/** Mapbox takes no layers until the basemap is in, a moment after the map's own style, and will not say what is on the map before then. */
const takesLayers = (map: mapboxgl.Map): boolean => { try { return !!map.getStyle(); } catch { return false; } };

export function useMapStyle(
 mapRef: React.RefObject<mapboxgl.Map | null>,
 mapLoaded: boolean,
 period: TimeOfDay,
 weather: AmbientWeather | null,
 appearance: WeatherAppearance,
 onStyleLoaded?: () => void,
 /** The map style to show (see mapLooks.ts). Every one but Default takes the place of the weather, and has a light of its own. */
 look: MapLook = "default",
 /** Mapbox has started. The style goes on now: waiting for a complete first view, as the weather does, takes many seconds in a moving car. */
 styleReady = mapLoaded,
) {
 const callback = useRef(onStyleLoaded);
 callback.current = onStyleLoaded;
 // Where the car is and whether the time of day was picked by hand: read when the camera moves, without restarting everything on each GPS update.
 const { forced, position } = useThemeMode();
 const lighting = useRef<Lighting>({ anchor: position, forced });
 lighting.current = { anchor: position, forced };
 useEffect(() => {
  const map = mapRef.current;
  if (!map || !styleReady) return;
  const changed = setMapLook(look, period);
  const style = lookStyle(look);
  // Mapbox says "styledata" from within every picture added or taken away, when the style is still half on.
  let busy = false;
  const putOn = () => {
   if (busy || !takesLayers(map)) return; // Asked again at the next "styledata".
   busy = true;
   try {
    for (const [id, other] of Object.entries(LOOK_STYLES)) if (id !== look) other.remove(map);
    if (style) style.apply(map, { offline: offlineMapShown(), period });
    else setStyleSettings(map, {});
    showGlobeLayers(map);
   } finally { busy = false; }
  };
  // As soon as the style exists, not only once everything in it has loaded (a map seen as a globe may take a while to say so).
  const ensureLook = () => { if (!busy && style && !style.isOn(map)) putOn(); };
  map.on("styledata", ensureLook);
  // The basemap comes in after the map's own style, and only then has settings to change.
  map.on("style.load", putOn);
  // The online and offline maps draw the look from different data, and the new basemap has not heard of its settings.
  window.addEventListener(MAP_SOURCE_EVENT, putOn);
  window.addEventListener(LIGHTS_EVENT, ensureLook);
  putOn();
  if (changed) window.dispatchEvent(new Event(LOOK_EVENT));
  return () => { map.off("styledata", ensureLook); map.off("style.load", putOn); window.removeEventListener(MAP_SOURCE_EVENT, putOn); window.removeEventListener(LIGHTS_EVENT, ensureLook); };
 }, [mapRef, styleReady, period, look]);
 // A style's light and sky go on with it, by day and by night, and again once the map has all it was loading (it seldom has while driving).
 const painted = useRef("default");
 useEffect(() => {
  const map = mapRef.current;
  if (!map || !mapLoaded) return;
  let pending = true;
  const wanted = look === "default" ? look : `${look}:${period}`;
  const apply = () => {
   if (!pending) return;
   const loaded = map.isStyleLoaded();
   if (!loaded && (painted.current === wanted || !takesLayers(map))) return;
   pending = !loaded;
   painted.current = wanted;
   applyMapAppearance(map, period, weather, Date.now(), appearance, () => lighting.current);
  };
  const restore = () => { pending = true; apply(); callback.current?.(); };
  map.on("style.load", restore);
  map.on("sourcedata", apply);
  apply();
  return () => { map.off("style.load", restore); map.off("sourcedata", apply); };
 }, [mapRef, mapLoaded, period, weather, appearance, look]);
 return { period };
}
