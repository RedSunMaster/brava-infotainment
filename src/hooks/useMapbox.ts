import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { ZOOM_LEVEL } from "../constants";
import type { Start } from "../startPosition";
import { applyClouds, applyDetail, LOOK_EVENT, NIGHT_MAX_ZOOM, applyNight, applyTerrain, applyTraffic, cloudsWanted, detailWanted, nightWanted, setCloudAppearance } from "../lib/mapStyle";
import cloudsUrl from "../../public/textures/earth-clouds.webp";
import lightsUrl from "../../public/textures/city-lights.webp";
import { useThemeMode } from "../ThemeContext";
import { basemapTileUnder, type BasemapTileEvent, mapDrawn, MAP_SOURCE_EVENT, MapSourceSwitcher, offlineMapReady, offlineMapShown, readMapSourceSetting, rootStyle } from "../lib/mapSource";
import { offlineBasemap } from "../lib/offlineStyle";

/** How long after the style is in the rest of the app waits for the first view to be complete. */
const MAX_LOAD_MS = 15_000;
/** How long the opening screen stays at least after the map's style is in, so the tiles round the car are there when it goes. */
const SETTLE_MS = 1200;
/** How long to look for the map in the picture once its data is there. Out in the country there may be next to nothing to see. */
const MAX_DRAW_MS = 2500;

export function useMapbox(container: React.RefObject<HTMLDivElement | null>, start: Start) {
	const startRef = useRef(start);
	const { period } = useThemeMode();
	const initialPeriod = useRef(period);
	const mapRef = useRef<mapboxgl.Map | null>(null);
	const [mapLoaded, setMapLoaded] = useState(false);
	/** The map under the middle of the screen is there and the tiles round it have had a moment: enough to open on, well before everything has loaded. */
	const [mapShowing, setMapShowing] = useState(false);
	// Mapbox has started, though the basemap may still be on its way (or never come): enough to show the car.
	const [styleReady, setStyleReady] = useState(false);

	useEffect(() => {
		if (!container.current) return;
		mapboxgl.accessToken = process.env.MAPBOX_TOKEN;
		// Standard, or the downloaded map when it is there and there is no network at all (or Settings asks for it). A network that
		// does not reach Mapbox shows up once its requests fail, and the switcher puts the downloaded map in.
		const config = { lightPreset: initialPeriod.current, showPointOfInterestLabels: true, show3dObjects: true, showHdRoads: detailWanted(), show3dTrees: detailWanted(), showLandmarkIcons: true };
		const startOffline = offlineMapReady() && (readMapSourceSetting() === "offline" || navigator.onLine === false);
		mapRef.current = new mapboxgl.Map({
			container: container.current,
			style: rootStyle(startOffline, config, startOffline ? offlineBasemap() : undefined),
			center: startRef.current.position,
			// Down at the car when its last place is known; otherwise the globe, until there is a fix to fly to.
			...(startRef.current.known ? { zoom: ZOOM_LEVEL, pitch: 45, bearing: startRef.current.heading } : { zoom: 1.5, pitch: 0 }),
			projection: "globe",
		});

		// Lets the dev tools (and UI tests) inspect the live map; never exposed in packaged builds.
		if (process.env.NODE_ENV !== "production") (window as unknown as { __bravaMap?: mapboxgl.Map }).__bravaMap = mapRef.current;
		const switcher = new MapSourceSwitcher(mapRef.current, startOffline, config, offlineBasemap);
		mapRef.current.once("styledata", () => setStyleReady(true));
		let loadLimit: number | undefined;
		let settle: number | undefined;
		// Set once a piece of the basemap itself (not traffic, hills or clouds) that lies under the middle of the screen has arrived.
		let middleThere = false;
		const onTile = (event: unknown) => {
			if (!basemapTileUnder(event as BasemapTileEvent, mapboxgl.MercatorCoordinate.fromLngLat(mapRef.current!.getCenter()))) return;
			middleThere = true;
			mapRef.current!.off("sourcedata", onTile);
		};
		// The data is there up to a second before the graphics chip has drawn anything from it, so the picture itself is looked at.
		let drawn = false, lookedAt = 0, lookingSince = 0;
		const onRender = () => {
			const now = performance.now();
			if (!(middleThere || offlineMapShown()) || now - lookedAt < 100) return;
			lookedAt = now;
			lookingSince ||= now;
			drawn = now - lookingSince > MAX_DRAW_MS || mapDrawn(mapRef.current!.getCanvas());
			if (drawn) mapRef.current!.off("render", onRender);
		};
		mapRef.current.on("render", onRender);
		mapRef.current.on("sourcedata", onTile);
		mapRef.current.on("style.load", () => {
			// Hills come from Mapbox. With no signal the Standard style may have failed to load, and Mapbox then refuses terrain
			// (the switcher puts it back once Mapbox is reachable).
			if (!offlineMapShown()) { try { applyTerrain(mapRef.current!); } catch { /* No Mapbox: no hills. */ } }
			applyTraffic(mapRef.current!); applyClouds(mapRef.current!, cloudsUrl, cloudsWanted()); void applyNight(mapRef.current!, nightWanted(), new Date(), lightsUrl); setCloudAppearance(mapRef.current!, initialPeriod.current);
			// Shadows (part of the detail setting) need the basemap's lights, which may come in a moment after the style. The offline map
			// has none, so this keeps trying until Standard is back.
			const map = mapRef.current!;
			if (!applyDetail(map, detailWanted())) { const retry = () => { if (applyDetail(map, detailWanted())) map.off("styledata", retry); }; map.on("styledata", retry); }
			// "load" waits for every tile in view. Following a moving car over a slow connection there is always another one, so do not wait
			// for ever. Last in here: with no basemap the calls above throw, and then the rest of the app has no map to work on yet.
			loadLimit ??= window.setTimeout(() => setMapLoaded(true), MAX_LOAD_MS);
			// Only with something to see: without a network, or with a slow one, "load" or the opening screen's own deadline decides.
			const showing = () => {
				if (drawn) { setMapShowing(true); return; }
				settle = window.setTimeout(showing, 100);
				// A map at rest draws nothing by itself.
				map.triggerRepaint();
			};
			settle ??= window.setTimeout(showing, SETTLE_MS);
		});
		// Live: the terminator creeps west a quarter of a degree a minute, so redraw the night side every minute, and straight away when the
		// screen wakes up or the app comes back to the front (the clock may have jumped).
		// Only while the globe is in view: drawing the night side takes the car computer about 100 ms (a visible stutter every minute
		// while driving, when it is not even shown). Zoomed in, it is just marked out of date and drawn once the camera comes back out.
		let nightStale = false;
		const drawNight = (evenLoading = false) => {
			const map = mapRef.current;
			if (!map || !(evenLoading || map.isStyleLoaded()) || !nightWanted()) return;
			if (map.getZoom() >= NIGHT_MAX_ZOOM) { nightStale = true; return; }
			nightStale = false;
			void applyNight(map, true, new Date(), lightsUrl);
		};
		const nightTimer = window.setInterval(() => drawNight(), 60 * 1000);
		mapRef.current.on("zoom", () => { if (nightStale && mapRef.current!.getZoom() < NIGHT_MAX_ZOOM) drawNight(); });
		const onVisible = () => { if (document.visibilityState === "visible") drawNight(); };
		document.addEventListener("visibilitychange", onVisible);
		const onFocus = () => drawNight();
		window.addEventListener("focus", onFocus);
		// A map style without a night side may just have gone: the shadow may never have been drawn, or be hours old. The map always has
		// tiles to reload then, which is no reason to wait.
		const onLook = () => drawNight(true);
		window.addEventListener(LOOK_EVENT, onLook);
		// Mapbox's map comes back with its own lights, whose shadows cost a fifth of the frame rate. (A plain event is only the setting: lights set then would cut nightfall short.)
		const onSource = (event: Event) => { const map = mapRef.current; if (map && event instanceof CustomEvent && !offlineMapShown() && !detailWanted()) applyDetail(map, false); };
		window.addEventListener(MAP_SOURCE_EVENT, onSource);
		mapRef.current.on("load", () => setMapLoaded(true));

		const resize = new ResizeObserver(() => mapRef.current?.resize());
        resize.observe(container.current);
        return () => {
			switcher.dispose();
			window.clearInterval(nightTimer);
			window.clearTimeout(loadLimit);
			window.clearTimeout(settle);
			document.removeEventListener("visibilitychange", onVisible);
			window.removeEventListener("focus", onFocus);
			window.removeEventListener(LOOK_EVENT, onLook);
			window.removeEventListener(MAP_SOURCE_EVENT, onSource);
			resize.disconnect();
			// Remove the map after the other hooks have cleaned up their layers and markers (they run later in this same unmount),
			// otherwise they touch a map that no longer has a style. This matters now that switching profiles remounts the app.
			const map = mapRef.current;
			setTimeout(() => map?.remove(), 0);
		};
	}, []);

	return { mapRef, mapLoaded, styleReady, mapShowing };
}
