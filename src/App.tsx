import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import { alpha, type Theme } from "@mui/material/styles";
import { useMapOcclusion } from "./hooks/useMapOcclusion";
import { useMapbox } from "./hooks/useMapbox";
import { useDestinationHighlight } from "./hooks/useDestinationHighlight";
import { useRoute } from "./hooks/useRoute";
import { useNavigation, type OffRoute } from "./hooks/useNavigation";
import { useSimulation } from "./hooks/useSimulation";
import { useCameraMode } from "./hooks/useCameraMode";
import NavigationCard from "./components/NavigationCard";
import MapControls from "./components/MapControls";
import {
	getRoute,
	getRoutes,
	type NormalizedManeuver,
	type NormalizedRoute,
	type RoutePreference,
} from "./lib/routing";
import { getMapboxRoutes } from "./lib/mapboxDirections";
import { LatestRequest } from "./lib/latestRequest";
import { isSameRoad, trafficIsOld, withLiveTraffic } from "./lib/routeRefresh";
import { RoutingProvider } from "./constants";
import { readStart } from "./startPosition";
import { Alert, Box, Typography } from "@mui/material";
import QuietNotice from "./components/QuietNotice";
import TripInfoCard from "./components/TripInfoCard";
import ConfirmNavDialog from "./components/ConfirmNavDialog";
import RouteAlerts from "./components/RouteAlerts";
import QuickStops from "./components/QuickStops";
import StopsEditor from "./components/StopsEditor";
import { NextStopCard, ReachedStopCard } from "./components/NextStopCard";
import { useStopPins } from "./hooks/useStopPins";
import { drivenPast, followStop, leftRoute, metresToStop, reachedStop, routeStillFits, shortName, stopArrivalStep, stopAtStep, withoutReached, type StopApproach, type TripStop } from "./lib/tripStops";
import { detourLabel, remainingTrip } from "./lib/tripMetrics";
import FasterRouteOffer from "./components/FasterRouteOffer";
import { describeSaving, findFasterRoute, remainingSeconds, routeSeconds, type FasterRoute } from "./lib/fasterRoute";
import { useTrafficLayer } from "./hooks/useTrafficLayer";
import { isSignificantTurn } from "./lib/cameraLookAhead";
import { buildRouteAlerts, HAZARD_ALERT_M } from "./lib/routeAlerts";
import { routeLineMetrics } from "./lib/routeLine";
import { routeStretches } from "./lib/routeConditions";
import { usePositionPuck } from "./hooks/usePuckPosition";
import CarControls from "./components/CarControls";
import { useLookLive } from "./hooks/useLookLive";
import { useMapStyle } from "./hooks/useMapStyle";
import { useGps } from "./hooks/useGps";
import { useRemoteDestination, type RemoteDestination } from "./hooks/useRemoteDestination";
import SentPlaceCard from "./components/SentPlaceCard";
import { useStatsSync } from "./hooks/useStatsSync";
import { useTripNames } from "./hooks/useTripNames";
import { useLocationSync } from "./hooks/useLocationSync";
import { useFogSync } from "./hooks/useFogSync";
import { usePhoneSync } from "./hooks/usePhoneSync";
import { carStats } from "./lib/carStats";
import { withOpenTrip } from "./lib/drives";
import { isUsableMapPoint } from "./lib/mapTapZone";
import { useKeyboardActions } from "./contexts/KeyboardContext";
import { locateOnRoute, routeCache, type RouteBounds } from "./lib/routeLocate";
import { useDeadReckoning } from "./hooks/useDeadReckoning";
import { STALE_MS, type LastFix } from "./lib/deadReckoning";
import { LiveSpeedSigns } from "./components/SpeedSigns";
import { createSpeedSignsFeed } from "./lib/speedSignsFeed";
import { limitAt, speedSignState } from "./lib/speedSigns";
import ClockWeatherChip from "./components/ClockWeatherChip";
import PhoneNotifications, { MessageCard, MessagesButton } from "./components/PhoneNotifications";
import ProfileDialog from "./components/ProfileDialog";
import { SIDE_DOCK_WIDTH, isDockSide } from "./lib/dockLayout";
import lightsUrl from "../public/textures/city-lights.webp";
import { useCameraPadding } from "./hooks/useCameraPadding";
import { useGlobeShowcase } from "./hooks/useGlobeShowcase";
import { useSplash } from "./hooks/useSplash";
import { wantsLocation } from "./lib/showcase";
import { CLOUDS_KEY, DETAIL_KEY, NIGHT_KEY, applyDetail, applyNight, presetFor, resolveWeather, setCloudsVisible, setLightPreset } from "./lib/mapStyle";
import { useThemeMode } from "./ThemeContext";
import DriveButton from "./components/DriveButton";
import { recordFrequentPlace } from "./lib/frequentPlaces";
import { readSavedPlaces, savePlace, setPlaceMarker, defaultMarker, type PlaceTarget } from "./lib/savedPlaces";
import { readFavourites, addFavourite, removeFavourite, setFavouriteMarker, nextMarker } from "./lib/favourites";
import { useRouteHazards } from "./hooks/useRouteHazards";
import { useExploration } from "./hooks/useExploration";
import { HEATMAP_KEY, HEATMAP_LAYER_ID } from "./lib/heatmapLayer";
import { useDrives } from "./hooks/useDrives";
import RoadSongs from "./components/RoadSongs";
import { ACCOUNT_EVENT } from "./lib/spotifyAccount";
import { readPlays, songsAt, type Heard } from "./lib/soundtrack";
import { useFreeDriveLimit } from "./hooks/useFreeDriveLimit";
import { useOnline } from "./hooks/useOnline";
import { PACMAN_GHOSTS_KEY, PACMAN_REGROW_KEY, PACMAN_SOUND_KEY, isSoundSetting, usePacman } from "./hooks/usePacman";
import { isMapCar, MAP_CAR_KEY, type MapCar, type ShownCar } from "./lib/mapCars";
import { isLookLayer, isMapLook, MAP_LOOK_KEY, seenFromAbove, shownLook, type MapLook } from "./lib/mapLooks";
import { GAME_MODE_KEY, initialGameMode, isGameMode, type GameMode } from "./lib/gameModes";
import { DEFAULT_REGROW, isRegrow } from "./lib/pacman";
import GameModesPanel from "./components/GameModesPanel";
import PacmanPanel from "./components/PacmanPanel";
import PacmanHud from "./components/PacmanHud";
import DriveHud from "./components/DriveHud";
import { GhostPanel, TripsPanel } from "./components/DrivePanels";
import { useTopDownLock } from "./hooks/useTopDownLock";
import { useProfiles } from "./contexts/ProfileContext";
import { ServiceBanner, ServiceDueNotice, ServicePanel, ServiceSummary } from "./components/ServiceMode";
import { useServiceLog, useServiceReminders } from "./hooks/useService";
import DiscoveryNotices from "./components/DiscoveryNotices";
import ExplorePanel from "./components/ExplorePanel";

import { usePersistentState, isBool } from "./lib/usePersistentState";
import { formatPhotonReverse, noRoadThere } from "./lib/offlineMaps";
import { distanceKm, fullPlaceDetails, placeDetails, sameBusinessName, type PlaceDetails } from "./lib/locationSearch";
import { forgetTrip, readRouteFile, saveRouteFile, saveTrip, tripAtStart, type SavedTrip } from "./lib/savedTrip";
import { packRoute, parseRoute, pickUpRoute, type SavedRoute } from "./lib/savedRoute";
import CloseRounded from "@mui/icons-material/CloseRounded";
import FlagRounded from "@mui/icons-material/FlagRounded";
import VisibilityOffRounded from "@mui/icons-material/VisibilityOffRounded";
import VisibilityRounded from "@mui/icons-material/VisibilityRounded";
import { useSpokenNavigation, type GuidanceStep } from "./hooks/useSpokenNavigation";
import {
	nextDrivingState,
	interactionLocked,
	type DrivingState,
} from "./lib/drivingState";

// The status bar and the dialogs it opens do not depend on the position, the route or the speed, so they are not redrawn with the
// rest of the screen on every GPS fix: on the car computer that redraw sat between each fix and the next tap.
const StatusBar = React.memo(ClockWeatherChip);
const PhoneNotificationsPanel = React.memo(PhoneNotifications);
const ProfileSwitcher = React.memo(ProfileDialog);
// In service mode the profile and phone buttons in the status bar do nothing.
const noop = (): void => undefined;

interface ClickDestination {
	coords: [number, number];
	placeName: string;
	details?: PlaceDetails;
}

type PendingNavAction = "destination" | "stop";

/** A place chosen and the route to it, waiting for Go or Add stop. */
interface PendingDest {
	coords: [number, number];
	buildingCoords: [number, number];
	placeName: string;
	details?: PlaceDetails;
	duration: string;
	distance: string;
	action: PendingNavAction;
	route: NormalizedRoute;
	routes: NormalizedRoute[];
	stops: TripStop[];
	/** The last of `stops`: those this would add to the trip under way. */
	added: TripStop[];
	/** The id of a destination sent from the phone. */
	sent?: string;
	/** Where the car was when the route was asked for, and where it ends. */
	from: [number, number];
	end: [number, number];
	/** What was left of the trip at `from`, to say how much longer a stop makes it. */
	left?: { km: number; seconds: number };
	/** Sent from the phone, or resumed after a restart: starts by itself unless cancelled. */
	autoStart?: boolean;
	/** The trip that was under way when the car was switched off. */
	resumed?: boolean;
}

interface SearchOptions {
	autoStart?: boolean;
	via?: TripStop[];
	resumed?: boolean;
	sent?: string;
	/** In the background: nothing on screen says it is running, and it holds nothing else up. */
	quiet?: boolean;
	/** The place's name and details, when they are still being looked up. Must not reject. */
	about?: Promise<{ placeName?: string; details?: PlaceDetails }>;
}

function mapFeatureName(feature: mapboxgl.MapboxGeoJSONFeature): string | null {
	const props = feature.properties ?? {};
	for (const key of [
		"name",
		"name_en",
		"name:en",
		"brand",
		"operator",
		"address",
	]) {
		const value = props[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return null;
}

function pointFeatureCoords(
	feature: mapboxgl.MapboxGeoJSONFeature,
): [number, number] | null {
	const geometry = feature.geometry as GeoJSON.Geometry | undefined;
	if (geometry?.type !== "Point") return null;
	const [lng, lat] = geometry.coordinates;
	return [lng, lat];
}

function featureScore(feature: mapboxgl.MapboxGeoJSONFeature): number {
	const layerId = feature.layer?.id?.toLowerCase() ?? "";
	const props = feature.properties ?? {};
	let score = 0;
	if (pointFeatureCoords(feature)) score += 20;
	if (mapFeatureName(feature)) score += 20;
	if (
		/poi|place|transit|airport|parking|school|hospital|park|shop/.test(layerId)
	) {
		score += 15;
	}
	if (typeof props.maki === "string") score += 10;
	if (/road|street|building|landuse|water|contour|hillshade/.test(layerId)) {
		score -= 20;
	}
	return score;
}

function destinationFromFeatures(
	features: mapboxgl.MapboxGeoJSONFeature[],
	fallbackCoords: [number, number],
): ClickDestination | null {
	const best = features
		.filter((feature) => mapFeatureName(feature))
		.sort((a, b) => featureScore(b) - featureScore(a))[0];
	if (!best) return null;
	return {
		coords: pointFeatureCoords(best) ?? fallbackCoords,
		placeName: mapFeatureName(best) ?? "Selected location",
	};
}

async function offlineReverseGeocode(
	coords: [number, number],
	fallbackName?: string,
): Promise<ClickDestination> {
	try {
		const bridge = (window as unknown as { electronOfflineMaps?: { reverse?: (c: [number, number]) => Promise<unknown> } }).electronOfflineMaps;
		if (bridge?.reverse) {
			const data = await bridge.reverse(coords);
			const found = formatPhotonReverse(data);
			if (found) {
				return {
					coords,
					placeName: found.placeName,
					details: found.address ? { address: found.address } : undefined,
				};
			}
		}
	} catch {
		/* Offline index unavailable; fall back to dropped pin. */
	}
	return { coords, placeName: fallbackName ?? "Dropped pin" };
}

async function reverseGeocodeDestination(
	coords: [number, number],
	name?: string,
): Promise<ClickDestination> {
	const token = process.env.MAPBOX_TOKEN;
	if (!token) {
		return offlineReverseGeocode(coords, name);
	}

	try {
		const [lng, lat] = coords;
		const params = new URLSearchParams({ longitude: String(lng), latitude: String(lat), limit: "10", access_token: token });
		const res = await fetch(`https://api.mapbox.com/search/searchbox/v1/reverse?${params}`, { signal: AbortSignal.timeout(8000) });
		if (!res.ok) throw new Error("Lookup unavailable");
		const data = await res.json();
		const feature = name ? data.features?.find((item: any) => item.properties?.feature_type === "poi" && typeof item.properties?.name === "string" && sameBusinessName(item.properties.name, name)) : data.features?.[0];
		if (!feature) return { coords, placeName: name ?? "Dropped pin" };
		const { mapboxId, ...details } = placeDetails(feature.properties);
		return {
			coords,
			placeName: feature?.properties?.name ?? "Dropped pin",
			// Only a business has opening hours and so on to ask for.
			details: feature.properties?.feature_type === "poi" ? { ...details, mapboxId } : details,
		};
	} catch {
		return offlineReverseGeocode(coords, name);
	}
}

/** Seconds until you reach the place being previewed: the whole trip, or just up to a newly added stop. */
function secondsToPlace(route: NormalizedRoute, action: PendingNavAction, stopCount: number): number | undefined {
	if (action === "stop") return route.legSeconds ? route.legSeconds.slice(0, stopCount).reduce((sum, value) => sum + value, 0) : undefined;
	return route.legSeconds ? route.legSeconds.reduce((sum, value) => sum + value, 0) : route.maneuvers.reduce((sum, step) => sum + (step.time ?? 0), 0);
}

function summarizeManeuvers(maneuvers: NormalizedManeuver[]) {
	const totalSecs = maneuvers.reduce((a, m) => a + (m.time ?? 0), 0);
	const totalKm = maneuvers.reduce((a, m) => a + (m.length ?? 0), 0);
	const hrs = Math.floor(totalSecs / 3600);
	const mins = Math.round((totalSecs % 3600) / 60);
	return {
		seconds: totalSecs,
		km: totalKm,
		duration: hrs > 0 ? `${hrs}h ${mins}m` : `${mins} min`,
		distance:
			totalKm >= 1
				? `${totalKm.toFixed(1)} km`
				: `${Math.round(totalKm * 1000)} m`,
	};
}

/** A round map pin showing an emoji, used for saved places and for cameras and hazards. */
function pinElement(symbol: string, ring: string, onTap: () => void): HTMLDivElement {
	const el = document.createElement("div");
	el.textContent = symbol;
	Object.assign(el.style, { width: "44px", height: "44px", borderRadius: "50%", background: "#fff", border: `3px solid ${ring}`, boxShadow: "0 2px 6px rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "24px", cursor: "pointer" });
	// Keep taps on a pin to the pin: otherwise the map underneath treats it as a tap or a press-and-hold on the map and picks a destination.
	el.addEventListener("click", onTap);
	for (const type of ["click", "dblclick", "mousedown", "mouseup", "touchstart", "touchend", "pointerdown", "pointerup", "contextmenu"]) el.addEventListener(type, event => event.stopPropagation());
	return el;
}

/** A small flat road sign that sits on the route line: roadworks diamond or no-entry disc. It is only to look at, not to tap. */
function roadSignElement(kind: "closure" | "incident"): HTMLDivElement {
	const el = document.createElement("div");
	el.style.pointerEvents = "none";
	el.innerHTML = kind === "closure"
		? '<svg width="38" height="38" viewBox="0 0 26 26"><circle cx="13" cy="13" r="12" fill="#d32f2f" stroke="#fff" stroke-width="2"/><rect x="6" y="11" width="14" height="4" fill="#fff"/></svg>'
		: '<svg width="40" height="40" viewBox="0 0 28 28"><path d="M14 2 26 14 14 26 2 14Z" fill="#ffa000" stroke="#111" stroke-width="2" stroke-linejoin="round"/><rect x="12.5" y="8" width="3" height="8" rx="1.5" fill="#111"/><circle cx="14" cy="19.5" r="1.8" fill="#111"/></svg>';
	return el;
}

export default function App() {
	const { period, weather, weatherAppearance, updatePosition } = useThemeMode();
	const mapContainer = useRef<HTMLDivElement>(null);
	const [turnsSlot, setTurnsSlot] = useState<HTMLElement | null>(null);
	const [updateNoteSlot, setUpdateNoteSlot] = useState<HTMLElement | null>(null);
	const simIndexRef = useRef(0);
	// Until there is a fix, the car is where it was last time.
	const [start] = useState(readStart);
	const lastPosRef = useRef<[number, number]>(start.position);
	const lastBearingRef = useRef<number>(start.heading);
	const lastSpeedRef = useRef<number>(0);
	// Nearest route vertex to a position, searched near the last known place first so a route that
	// passes the same spot twice cannot make progress (or the speed limit) jump to the other pass.
	const routeDistances = useRef(routeCache()).current;
	const routeHintRef = useRef(0);
	const routeHintFor = useRef<[number, number][] | null>(null);
	const closestRouteIndex = useCallback((pos: [number, number], coords: [number, number][], speed: number, bearing: number): number => {
		// A new route starts at the car. The place on the old one could be near a leg kilometres into this one.
		if (routeHintFor.current !== coords) { routeHintFor.current = coords; routeHintRef.current = 0; }
		const { legEnd, from } = routeBounds();
		const located = locateOnRoute(coords, routeDistances(coords), pos, from ?? routeHintRef.current, speed, bearing, legEnd);
		routeHintRef.current = located.segment;
		return located.t >= 0.5 ? Math.min(coords.length - 1, located.segment + 1) : located.segment;
	}, [routeDistances]);
	// The last position that really came from the GPS receiver (not simulated or estimated).
	const lastFixRef = useRef<LastFix | null>(null);
	// While the first fix after a gap is dealt with: where on the route the one before the gap was.
	const beforeGapRef = useRef<{ coords: [number, number][]; segment: number } | null>(null);
	const navDestRef = useRef<[number, number] | null>(null);
	const navBuildingRef = useRef<[number, number] | null>(null);
	// The stops still to come, in order. The ref is for the position and routing callbacks; the state draws them.
	const navStopsRef = useRef<TripStop[]>([]);
	const [navStops, setNavStops] = useState<TripStop[]>([]);
	const setStops = useCallback((stops: TripStop[]) => { navStopsRef.current = stops; setNavStops(stops); }, []);
	// The stop just reached, shown until dismissed or the car has driven on from where it got there.
	const [reached, setReached] = useState<{ stop: TripStop; at: [number, number] } | null>(null);
	// How the car has gone by the next stop, and that stop once it has been driven past.
	const approachRef = useRef<StopApproach | null>(null);
	const [passedStop, setPassedStop] = useState<TripStop | null>(null);
	// Every place still to go to while the order is being changed, destination last; null when the list is shut.
	const [stopDraft, setStopDraft] = useState<TripStop[] | null>(null);
	const [provider, setProvider] = useState<RoutingProvider>("mapbox");
	const [openPanel, setOpenPanel] = useState<"search" | "settings" | "media" | "climate" | null>(null);
	const [stopCategory, setStopCategory] = useState<string | null>(null);
	useEffect(() => { if (openPanel !== "search") setStopCategory(null); }, [openPanel]);
	const [navActive, setNavActive] = useState(false);
	const [navToolsOpen, setNavToolsOpen] = useState(false);
	const { hideKeyboard } = useKeyboardActions();
	// Whether any menu is open, and how to close them all: read by the map's tap handler.
	const menuRef = useRef({ open: false, close: () => {} });
	menuRef.current = { open: openPanel !== null || navToolsOpen, close: () => { setOpenPanel(null); setNavToolsOpen(false); hideKeyboard(); } };
	const previewMode =
		new URLSearchParams(window.location.search).get("preview") ===
		"car-portrait";
	// Whether the car on the map is where it is now, not only where it was last time.
	const positionLiveRef = useRef(previewMode);
	const [drivingState, setDrivingState] = useState<DrivingState>("unknown");
	const [routeError, setRouteError] = useState<string | null>(null);
	const [savedPlaces, setSavedPlaces] = useState(readSavedPlaces);
	// Set while the search panel is choosing the Home or Work address.
	const [placeSlot, setPlaceSlot] = useState<PlaceTarget | null>(null);
	const [favourites, setFavourites] = useState(readFavourites);
	const [profilesOpen, setProfilesOpen] = useState(false);
	const [phoneOpen, setPhoneOpen] = useState(false);
	const openProfiles = useCallback(() => setProfilesOpen(true), []);
	const closeProfiles = useCallback(() => setProfilesOpen(false), []);
	const togglePhone = useCallback(() => setPhoneOpen((open) => !open), []);
	const openPhone = useCallback(() => setPhoneOpen(true), []);
	const closePhone = useCallback(() => setPhoneOpen(false), []);
	// Clear view: just the map and, if navigating, the guidance. Not remembered, so the car never starts with its controls hidden.
	const [clearView, setClearView] = useState(false);
	const enterClearView = useCallback(() => { setOpenPanel(null); setPhoneOpen(false); setProfilesOpen(false); setDockEditing(false); setClearView(true); }, []);
	const [dockEditing, setDockEditing] = useState(false);
	const [showClouds, setShowClouds] = usePersistentState(CLOUDS_KEY, true, isBool);
	const [showNight, setShowNight] = usePersistentState(NIGHT_KEY, true, isBool);
	const [mapDetail, setMapDetail] = usePersistentState(DETAIL_KEY, false, isBool);
	const [globeIdle, setGlobeIdle] = usePersistentState("brava-globe-idle", true, isBool);
	const [dockSide, setDockSide] = usePersistentState("brava-dock-side", "bottom" as "bottom" | "left" | "right", isDockSide);
	// Everything that is not the dock keeps clear of a dock at the left or right edge.
	const insetLeft = 24 + (dockSide === "left" ? SIDE_DOCK_WIDTH : 0);
	const insetRight = 24 + (dockSide === "right" ? SIDE_DOCK_WIDTH : 0);
	const [hazardAlerts, setHazardAlerts] = usePersistentState("brava-hazard-alerts", true, isBool);
	const [arrivedAt, setArrivedAt] = useState<string | null>(null);
	const navDestNameRef = useRef<string | null>(null);
	// True while the latest raw position is within 30 m of the end of the route.
	const [nearRouteEnd, setNearRouteEnd] = useState(false);
	const [routeBusy, setRouteBusy] = useState(false);
	const [selectingBuilding, setSelectingBuilding] = useState<[number, number] | null>(null);
	const [isRerouting, setIsRerouting] = useState(false);
	const [changingStops, setChangingStops] = useState(false);
	// Routes being worked out, each kind on its own: a place someone chose, a change to the trip's stops, and a new route after leaving the old one.
	const [previews] = useState(() => new LatestRequest(busy => { setRouteBusy(busy); if (!busy) setSelectingBuilding(null); }));
	const [stopChanges] = useState(() => new LatestRequest(setChangingStops));
	const [reroutes] = useState(() => new LatestRequest(setIsRerouting));
	const [vehicleSpeedMs, setVehicleSpeedMs] = useState(0);
	const [activeRoute, setActiveRoute] = useState<NormalizedRoute | null>(null);
	const [routePosition, setRoutePosition] = useState(0);
	const activeRouteRef = useRef<NormalizedRoute | null>(null);
	activeRouteRef.current = activeRoute;
	const [trafficStale, setTrafficStale] = useState(false);
	const trafficAt = useRef(0);
	// Warnings the driver has put away, for the rest of the trip.
	const [dismissedAlerts, setDismissedAlerts] = useState<ReadonlySet<string>>(new Set());
	const [routePreferences, setRoutePreferences] = useState<RoutePreference[]>(() => {
		try { const saved = JSON.parse(localStorage.getItem("brava-route-preferences") ?? "[]"); return Array.isArray(saved) ? saved.filter(value => ["toll", "ferry", "unpaved"].includes(value)) : []; } catch { return []; }
	});
	useEffect(() => { try { localStorage.setItem("brava-route-preferences", JSON.stringify(routePreferences)); } catch { /* Keep preferences for this session. */ } }, [routePreferences]);
	const [pendingDest, setPendingDest] = useState<PendingDest | null>(null);
	// Read when a route arrives, which can be before the screen has caught up.
	const pendingDestRef = useRef<PendingDest | null>(null);
	const showPreview = (next: PendingDest | null) => { pendingDestRef.current = next; setPendingDest(next); };

	const { mapRef, mapLoaded, styleReady, mapShowing } = useMapbox(mapContainer, start);
	// The car at its last place does not wait for every tile round it: over a slow connection that can take longer than the opening screen.
	const carReady = mapLoaded || (start.known && styleReady);
	// Explore mode: fog of war over everywhere this profile has not driven.
	const { active: activeProfile, profiles, inService } = useProfiles();
	// Service mode: an empty profile for the garage, with the distance it is driven logged from real fixes.
	const serviceLog = useServiceLog(inService);
	// One game mode at a time. Fog of War was a switch before there were modes, so that switch carries over.
	const [gameMode, setGameMode] = usePersistentState<GameMode>(GAME_MODE_KEY, initialGameMode((() => { try { return localStorage; } catch { return null; } })()), isGameMode);
	const fogOn = gameMode === "fog";
	// With a last place known the map opens there, so it can be shown while its far tiles are still coming. Not under fog or in the
	// maze: those cover the map, and only go on once it has loaded.
	const splashGone = useSplash(mapLoaded || (start.known && mapShowing && !fogOn && gameMode !== "pacman"));
	const [mapLook, setMapLook] = usePersistentState<MapLook>(MAP_LOOK_KEY, "default", isMapLook);
	// The style on the map, which the car matches.
	const lookRef = useRef<MapLook>("default");
	lookRef.current = shownLook(mapLook, gameMode);
	const [mapCar, setMapCar] = usePersistentState<MapCar>(MAP_CAR_KEY, "shuttle", isMapCar);
	const mapCarRef = useRef<ShownCar>({ car: mapCar, period });
	mapCarRef.current = { car: mapCar, period };
	const topDownRef = useRef(false);
	topDownRef.current = seenFromAbove(lookRef.current, gameMode);
	const [pacmanRegrow, setPacmanRegrow] = usePersistentState(PACMAN_REGROW_KEY, DEFAULT_REGROW, isRegrow);
	// The route line on the map (set once useRoute below exists) always shows through the fog.
	const fogRouteRef = useRef<() => [number, number][] | null>(() => null);
	// The car (set once usePositionPuck below exists), and how much fog covers it on screen: it then shows as an outline.
	const fogPuckRef = useRef<() => [number, number] | null>(() => null);
	const puckFogRef = useRef(0);
	const [showHeatmap, setShowHeatmap] = usePersistentState(HEATMAP_KEY, false, isBool);
	const explore = useExploration(mapRef, mapLoaded, activeProfile.id, fogOn, showHeatmap && gameMode !== "pacman", process.env.MAPBOX_TOKEN, fogRouteRef, fogPuckRef, puckFogRef);
	const [pacmanGhosts, setPacmanGhosts] = usePersistentState(PACMAN_GHOSTS_KEY, true, isBool);
	const [pacmanSound, setPacmanSound] = usePersistentState<"off" | "quiet" | "normal">(PACMAN_SOUND_KEY, "normal", isSoundSetting);
	const pacman = usePacman(mapRef, mapLoaded, activeProfile.id, gameMode === "pacman", pacmanRegrow, fogPuckRef, pacmanGhosts, pacmanSound);
	// Pac-Man is played from straight above; the map can still be turned by hand.
	useTopDownLock(mapRef, mapLoaded, topDownRef.current);
	// Every real or simulated fix goes to Fog of War's map (always) and to Pac-Man (which eats dots only while it is the mode).
	// Trips: every drive is recorded and scored, whichever mode is on. The ghost is only drawn in Ghost Race.
	const driveLimitRef = useRef<() => number | null>(() => null);
	const driveDestinationRef = useRef<() => [number, number] | null>(() => navDestRef.current);
	const [smoothHud, setSmoothHud] = usePersistentState("brava-smooth-hud", true, isBool);
	const drives = useDrives(mapRef, mapLoaded, activeProfile.id, gameMode === "ghost", driveLimitRef, driveDestinationRef);
	const [roadSongs, setRoadSongs] = useState<Heard[] | null>(null);
	const closeRoadSongs = useCallback(() => setRoadSongs(null), []);
	const tripsRef = useRef(drives.trips);
	tripsRef.current = drives.trips;
	// Picking another Spotify account restarts the music player (and only that) on it.
	const [accountEpoch, setAccountEpoch] = useState(0);
	useEffect(() => {
		const changed = () => setAccountEpoch(n => n + 1);
		window.addEventListener(ACCOUNT_EVENT, changed);
		return () => window.removeEventListener(ACCOUNT_EVENT, changed);
	}, []);
	const exploreSeedHeat = explore.seedHeat;
	useEffect(() => {
		if (!drives.loaded) return;
		exploreSeedHeat(drives.trips);
	}, [drives.loaded, drives.trips, exploreSeedHeat]);
	const exploreFix = explore.recordFix, pacmanFix = pacman.recordFix, driveFix = drives.recordFix;
	/** Real fixes also feed the speed-limit lookup used when no route gives the limit (set up with the speed signs below). */
	const freeLimitFixRef = useRef<(pos: [number, number]) => void>(() => undefined);
	const recordExploreFix = useCallback((pos: [number, number], speed: number, bearing: number | null, time: number | null = null) => { exploreFix(pos, time ?? undefined); pacmanFix(pos); driveFix(pos, speed, bearing, time); freeLimitFixRef.current(pos); }, [exploreFix, pacmanFix, driveFix]);
	const [showTraffic, setShowTraffic] = useState(() => { try { return localStorage.getItem("brava-show-traffic") !== "off"; } catch { return true; } });
	useEffect(() => { try { localStorage.setItem("brava-show-traffic", showTraffic ? "on" : "off"); } catch { /* Keep the choice for this session. */ } }, [showTraffic]);
	useTrafficLayer(mapRef, mapLoaded, showTraffic && gameMode !== "pacman", navActive || !!pendingDest);
	const routeMeters = useMemo(() => routeLineMetrics(activeRoute?.coords ?? []).meters, [activeRoute?.coords]);
	const routeHazards = useRouteHazards(activeRoute?.coords, hazardAlerts);
	const routeAlerts = useMemo(() => activeRoute ? buildRouteAlerts({ incidents: activeRoute.incidents, closures: activeRoute.closures, hazards: routeHazards, trafficDelaySeconds: activeRoute.trafficDelaySeconds, meters: routeMeters, position: routePosition, stale: trafficStale, coords: activeRoute.coords }).filter(alert => !dismissedAlerts.has(alert.id)) : [], [activeRoute, routeMeters, routePosition, trafficStale, routeHazards, dismissedAlerts]);
	// Hazard pins are made once per route and removed as the car passes them, not rebuilt on every position update.
	const hazardPins = useRef(new Map<string, mapboxgl.Marker>());
	useEffect(() => {
		const map = mapRef.current;
		if (!map || !mapLoaded || !activeRoute) return;
		const pins = hazardPins.current;
		for (const item of routeHazards) {
			const marker = new mapboxgl.Marker({ element: pinElement(item.kind === "hazard" || item.kind === "level_crossing" ? "\u26A0\uFE0F" : "\uD83D\uDCF7", "#f59e0b", () => marker.togglePopup()) }).setLngLat(item.coords).setPopup(new mapboxgl.Popup().setText(item.label)).addTo(map);
			marker.getElement().setAttribute("aria-label", item.label);
			pins.set(item.id, marker);
		}
		return () => { pins.forEach(marker => marker.remove()); pins.clear(); };
	}, [mapLoaded, activeRoute, routeHazards]);
	useEffect(() => {
		for (const item of routeHazards) {
			if (item.index >= routePosition) continue;
			hazardPins.current.get(item.id)?.remove();
			hazardPins.current.delete(item.id);
		}
	}, [routePosition, routeHazards]);
	// Tapping a pin starts navigation there, but only while parked and idle, like the Home and Work buttons.
	const goToPlaceRef = useRef<(coords: [number, number], name: string, building?: [number, number]) => void>(() => {});
	goToPlaceRef.current = (coords, name, building) => { if (!navActive && !routeBusy) handleQuickDestination(coords, name, building); };
	useEffect(() => {
		const map = mapRef.current;
		if (!map || !mapLoaded) return;
		const places = [
			...(["home", "work"] as const).flatMap(slot => savedPlaces[slot] ? [{ key: slot, name: savedPlaces[slot]!.name, label: slot === "home" ? "Home" : "Work", marker: savedPlaces[slot]!.marker ?? defaultMarker(slot), coords: savedPlaces[slot]!.coords, building: savedPlaces[slot]!.buildingCoords }] : []),
			...favourites.map(item => ({ key: item.id, name: item.name, label: "Favourite", marker: item.marker, coords: item.coords, building: item.buildingCoords })),
		];
		const markers = places.map(place => {
			const marker = new mapboxgl.Marker({ element: pinElement(place.marker, "#2563eb", () => goToPlaceRef.current(place.coords, place.name, place.building)) }).setLngLat(place.building ?? place.coords).addTo(map);
			marker.getElement().setAttribute("aria-label", `Navigate to ${place.label}: ${place.name}`);
			return marker;
		});
		return () => markers.forEach(marker => marker.remove());
	}, [mapLoaded, savedPlaces, favourites]);
	// The globe's clouds follow the setting (and are applied again whenever the style reloads, in useMapbox).
	useEffect(() => { const map = mapRef.current; if (map && mapLoaded) setCloudsVisible(map, showClouds); }, [showClouds, mapLoaded]);
	// Shadows, 3D trees and lane markings follow their setting (and are applied again whenever the style reloads, in useMapbox).
	useEffect(() => { const map = mapRef.current; if (map && mapLoaded) applyDetail(map, mapDetail); }, [mapDetail, mapLoaded]);
	// The globe's night side follows its setting too, and the lighting preset goes with it (the globe is lit as day only while the night side is drawn).
	useEffect(() => {
		const map = mapRef.current;
		if (!map || !mapLoaded) return;
		void applyNight(map, showNight, new Date(), lightsUrl);
		setLightPreset(map, presetFor(period, map.getZoom(), period, showNight));
	}, [showNight, mapLoaded]); // eslint-disable-line
	// While a stop is being previewed or the order changed, the blue pin stays on the destination and not on the stop.
	const draftEnd = stopDraft?.[stopDraft.length - 1];
	useDestinationHighlight(mapRef, mapLoaded, selectingBuilding
		?? (pendingDest ? pendingDest.action === "stop" ? navBuildingRef.current : pendingDest.buildingCoords : null)
		?? (draftEnd ? draftEnd.building ?? draftEnd.coords : navActive || arrivedAt ? navBuildingRef.current : null));
	const draftStops = useMemo(() => stopDraft?.slice(0, -1), [stopDraft]);
	useStopPins(mapRef, mapLoaded, pendingDest?.stops ?? draftStops ?? navStops, reached?.stop ?? null);
	const {
		coordsRef,
		maneuversRef,
		maneuvers,
		applyRoute,
		refreshTimings,
		drawRoute,
		drawConditions,
		drawAlternatives,
		alternativeAt,
		clearRoute,
		trimRouteByDistance,
		drawnCoords,
		setLegEnd,
	} = useRoute(mapRef);
	const nextStopIndex = useCallback(() => {
		const step = navStopsRef.current.length ? stopArrivalStep(maneuversRef.current, navStopsRef.current.length, 0) : undefined;
		return step == null ? undefined : maneuversRef.current[step]?.begin_shape_index;
	}, []);
	// The car may have passed the next stop during a gap, so the first fix after one is matched from where it was before, with nothing ruled out.
	const routeBounds = useCallback((): RouteBounds => {
		const before = beforeGapRef.current;
		return before && before.coords === coordsRef.current ? { from: before.segment } : { legEnd: nextStopIndex() };
	}, [nextStopIndex]);
	// On a trip with stops, the line past the next stop is drawn faint and underneath, so where the route crosses or doubles back
	// over itself it is clear which way to go now. Counted back from the destination, as a reached stop stays in the route.
	useEffect(() => {
		const step = navActive && navStops.length ? stopArrivalStep(maneuvers, navStops.length, 0) : undefined;
		const index = step == null ? undefined : maneuvers[step]?.begin_shape_index;
		setLegEnd(index == null ? null : coordsRef.current, index ?? null);
	}, [navActive, navStops, maneuvers]);
	// Incidents and closures still ahead: painted on the route line, with a small road sign where each begins. Redrawn only when one
	// is passed, not on every position update.
	const passedAlerts = useMemo(() => activeRoute
		? (activeRoute.incidents ?? []).filter(item => (item.end ?? item.index) < routePosition).length + (activeRoute.closures ?? []).filter(closure => closure.end < routePosition).length
		: 0, [activeRoute, routePosition]);
	useEffect(() => {
		const map = mapRef.current;
		if (!map || !mapLoaded) return;
		const stretches = routeStretches(activeRoute, routePosition);
		drawConditions(stretches);
		const signs = stretches.map(item => {
			const sign = new mapboxgl.Marker({ element: roadSignElement(item.kind) }).setLngLat(item.coords[0]).addTo(map);
			sign.getElement().setAttribute("aria-label", item.kind === "closure" ? item.description : `Traffic incident: ${item.description}`);
			return sign;
		});
		return () => signs.forEach(sign => sign.remove());
	}, [mapLoaded, activeRoute, passedAlerts]); // routePosition is read when one is passed
	fogRouteRef.current = drawnCoords;

	// ── Camera ─────────────────────────────────────────────────────────────────
	const {
		cameraMode,
		orientation,
		followingRef,
		orientationRef,
		cameraTransitionRef,
		showOverview,
		resumeFollowing,
		toggleOrientation,
	} = useCameraMode(mapRef);

	const mapOffset = useMapOcclusion(mapRef, carReady);
	// Centres the map (the globe when zoomed out, the car when driving) in the space the bars and docks leave free.
	const paddingHold = useRef(false);
	const cameraPadding = useCameraPadding(mapRef, carReady, cameraMode, paddingHold);

	// ── Puck — render loop drives both model and camera ────────────────────────
	const lookAheadRef = useRef<{ enabled: boolean; distanceToNextM: number | null; significantTurn?: boolean }>({ enabled: false, distanceToNextM: null });
	const { updatePuck, startRoute, endRoute, smoothLocate, syncPuck, puckPosition } = usePositionPuck(
		mapRef,
		carReady,
		start.position,
		start.heading,
		coordsRef,
		followingRef,
		orientationRef,
		cameraTransitionRef,
		trimRouteByDistance,
		mapOffset,
		lookAheadRef,
		puckFogRef,
		topDownRef,
		positionLiveRef,
		routeBounds,
		lookRef,
		mapCarRef,
	);
	fogPuckRef.current = puckPosition;

	useMapStyle(mapRef, mapLoaded || mapShowing, period, weather, weatherAppearance, () => {
		syncPuck(lastPosRef.current, lastBearingRef.current, lastSpeedRef.current);
	}, lookRef.current, styleReady);
	useLookLive(mapRef, lookRef.current, resolveWeather(weatherAppearance, weather).effect.rain?.intensity ?? 0, drives.trips, explore.drivenRoads);

	/** Keeps the trip as it now is, to carry on with after the car has been switched off. */
	function keepTrip() {
		if (navDestRef.current) saveTrip({ coords: navDestRef.current, buildingCoords: navBuildingRef.current ?? navDestRef.current, name: navDestNameRef.current ?? "your destination", stops: navStopsRef.current });
	}

	// A stop the car has reached is done: a reroute afterwards must not send it back to it.
	const finishNextStop = useCallback((pos: [number, number]) => {
		const [done, ...rest] = navStopsRef.current;
		if (!done) return;
		setStops(rest);
		setReached({ stop: done, at: pos });
		setStopDraft(draft => draft && draft.filter(place => place !== done));
		keepTrip();
		// "Stop" is one sent from the phone with no name of its own.
		if (done.name !== "Stop") recordFrequentPlace(done.name, done.coords, done.building);
	}, [setStops]);
	const dropReachedStop = useCallback((pos: [number, number]) => {
		setReached(previous => previous && distanceKm(pos, previous.at) > 0.2 ? null : previous);
		const next = navStopsRef.current[0];
		if (!next) return;
		const arrival = stopArrivalStep(maneuversRef.current, navStopsRef.current.length, 0);
		const kerb = arrival == null ? undefined : coordsRef.current[maneuversRef.current[arrival].begin_shape_index];
		if (reachedStop(pos, next, lastSpeedRef.current, kerb)) { finishNextStop(pos); return; }
		approachRef.current = followStop(approachRef.current, next, metresToStop(pos, next, kerb));
		setPassedStop(drivenPast(approachRef.current) ? next : null);
	}, [finishNextStop]);

	// ── Reroute ────────────────────────────────────────────────────────────────
	/** A route from where the car is now to `end`, by way of `stops`. Throws when there is none. */
	async function routeFromHere(end: [number, number], stops: TripStop[], building?: [number, number]): Promise<NormalizedRoute> {
		const route = await getRoute(lastPosRef.current, end, provider, stops.map(stop => stop.coords), building, fromHere());
		if (route.coords.length < 2 || !route.maneuvers.length) throw new Error("No drivable route was found.");
		return route;
	}
	/** What a request for a route from here says about the car. Heading only when moving: a receiver's heading at a standstill is the last one it had, which may be stale. */
	const fromHere = () => ({ avoid: routePreferences, speedMs: lastSpeedRef.current, headingDeg: lastSpeedRef.current > 2 ? lastBearingRef.current : undefined });

	/**
	 * Guides along this route from here. Every new route comes through this, so nothing meant for the old one is left behind: an answer
	 * still on its way was for the trip as it was, and an offer of a faster road or a complaint about the last request is out of date.
	 */
	function startOnRoute(route: NormalizedRoute, keepView = false) {
		reroutes.cancel();
		applyRoute(route);
		if (navDestRef.current) saveRouteFile(packRoute(route, navDestRef.current, navStopsRef.current.map(stop => stop.coords)));
		setActiveRoute(route);
		setRoutePosition(0);
		setNearRouteEnd(false);
		setFasterOffer(null);
		setRouteError(null);
		setTrafficStale(false);
		trafficAt.current = Date.now();
		simIndexRef.current = 0;
		resetNavigation();
		startRoute();
		// A stop being looked at stays on the map until it is added or not.
		const preview = pendingDestRef.current;
		if (preview) drawRoute(preview.route.coords, preview.route.congestion);
		else if (!keepView) resumeFollowing();
	}

	const announceRef = useRef<(text: string) => void>(() => {});
	const handleOffRoute = useCallback(async ({ first }: OffRoute): Promise<boolean | void> => {
		if (approachRef.current) approachRef.current = leftRoute(approachRef.current);
		if (!navDestRef.current || reroutes.busy || stopChanges.busy) return;
		const request = reroutes.start();
		if (first) announceRef.current("Rerouting.");
		try {
			const route = await routeFromHere(navDestRef.current, navStopsRef.current, navBuildingRef.current ?? undefined);
			if (!request.current() || !navDestRef.current) return;
			startOnRoute(route);
			return true;
		} catch {
			// Replaced by another route, or the trip has ended: not a failure.
			if (request.current()) return false;
		} finally {
			request.done();
		}
	}, [applyRoute, provider, routePreferences]);

	const {
		currentStep,
		setInstruction,
		onPositionUpdate,
		resetNavigation,
		distanceToNextM,
		timeToNextS,
		rerouteFailed,
	} = useNavigation(
		mapRef,
		maneuversRef,
		coordsRef,
		simIndexRef,
		handleOffRoute,
		routeBounds,
	);
	lookAheadRef.current = { enabled: navActive, distanceToNextM: navActive ? distanceToNextM : null, significantTurn: isSignificantTurn(maneuvers[currentStep + 1]) };

	// ── Position update ────────────────────────────────────────────────────────
	const trackedPositionUpdate = useCallback(
		async (
			pos: [number, number],
			bearing: number,
			speed: number,
			prov: RoutingProvider,
			trusted = false,
		) => {
			lastPosRef.current = pos;
			updatePosition(pos);
			lastBearingRef.current = bearing;
			lastSpeedRef.current = speed;
			setVehicleSpeedMs(speed);
			setDrivingState((previous) => nextDrivingState(previous, speed));
			const routeEnd = coordsRef.current[coordsRef.current.length - 1];
			if (coordsRef.current.length) setRoutePosition(closestRouteIndex(pos, coordsRef.current, speed, bearing));
			setNearRouteEnd(!!routeEnd && distanceKm(pos, routeEnd) < 0.03);
			updatePuck(pos, bearing, speed);
			// Not behind navActive: there are no stops otherwise, and the simulator holds this from before navigation began.
			dropReachedStop(pos);
			await onPositionUpdate(pos, bearing, speed, prov, trusted);
		},
		[updatePuck, onPositionUpdate, updatePosition, closestRouteIndex, dropReachedStop],
	);

	// ── GPS ────────────────────────────────────────────────────────────────────
	const { status: gpsStatus } = useGps(
		useCallback(
			(pos: [number, number], bearing: number, speed: number, time: number | null) => {
				const before = lastFixRef.current;
				lastFixRef.current = { pos, time: Date.now(), speed, heading: bearing };
				positionLiveRef.current = true;
				serviceLog.record(pos, speed, time ?? Date.now());
				// Real fixes explore and are recorded as trips; dead reckoning is neither.
				recordExploreFix(pos, speed, bearing, time);
				// While guiding, the tracked update does everything below (and the route progress) itself; doing both moved the car
				// marker and set the same state twice for every fix.
				if (navActive && !isRerouting) {
					beforeGapRef.current = before?.on && lastFixRef.current.time - before.time > STALE_MS ? before.on : null;
					if (coordsRef.current.length > 0) {
						simIndexRef.current = closestRouteIndex(pos, coordsRef.current, speed, bearing);
						lastFixRef.current.on = { coords: coordsRef.current, segment: routeHintRef.current };
					}
					void trackedPositionUpdate(pos, bearing, speed, provider);
					beforeGapRef.current = null;
					return;
				}
				lastPosRef.current = pos;
				updatePosition(pos);
				lastBearingRef.current = bearing;
				lastSpeedRef.current = speed;
				setVehicleSpeedMs(speed);
				setDrivingState((previous) => nextDrivingState(previous, speed));

				updatePuck(pos, bearing, speed);
				if (navActive) dropReachedStop(pos);
			},
			[
				navActive,
				isRerouting,
				updatePuck,
				trackedPositionUpdate,
				provider,
				recordExploreFix,
				serviceLog.record,
				closestRouteIndex,
				updatePosition,
				dropReachedStop,
			],
		),
		start.heading,
	);

	// ── Simulation ─────────────────────────────────────────────────────────────
	const isDriving = interactionLocked(
		previewMode,
		gpsStatus === "fix",
		drivingState,
	);
	// Keep moving along the route through tunnels and other GPS dropouts.
	const estimating = useDeadReckoning(
		navActive && !isRerouting && !pendingDest,
		coordsRef,
		lastFixRef,
		useCallback((pos: [number, number], bearing: number, speed: number) => { void trackedPositionUpdate(pos, bearing, speed, provider, true); }, [trackedPositionUpdate, provider]),
		nextStopIndex,
	);
	// Where guidance has got to, for the callbacks that ask for routes.
	const guidanceNow = useRef({ maneuvers, currentStep, timeToNextS, distanceToNextM, routePosition });
	guidanceNow.current = { maneuvers, currentStep, timeToNextS, distanceToNextM, routePosition };
	// ── Live traffic ───────────────────────────────────────────────────────────
	// Asked for from where the car is, by the stops still to come, so it still fits once a stop is behind. Straight from Mapbox: the
	// offline router has no traffic to give. A route worked out offline is swapped for a live one as soon as there is an answer.
	useEffect(() => {
		if (!navActive || !activeRoute || provider !== "mapbox" || pendingDest) return;
		let cancelled = false;
		const check = async () => {
			if (!navDestRef.current || reroutes.busy || stopChanges.busy) return;
			const driven = routeHintFor.current === activeRoute.coords ? routeHintRef.current : 0;
			const ahead = [lastPosRef.current, ...activeRoute.coords.slice(driven + 1)];
			let routes: NormalizedRoute[] = [];
			try { routes = await getMapboxRoutes(lastPosRef.current, navDestRef.current, navStopsRef.current.map(stop => stop.coords), true, navBuildingRef.current ?? undefined, fromHere()); } catch { /* The age of the last answer says how it is going. */ }
			// The route may have been replaced before this effect has heard of it.
			if (cancelled || coordsRef.current !== activeRoute.coords || reroutes.busy || stopChanges.busy) return;
			const same = routes.find(route => isSameRoad(route.coords, ahead));
			if (activeRoute.offline) {
				// Not on top of a turn, which would be announced again.
				const live = same ?? routes[0];
				if (live?.maneuvers.length && live.coords.length > 1 && (guidanceNow.current.distanceToNextM ?? Infinity) > 300) startOnRoute(live, true);
				return;
			}
			if (same) {
				const updated = withLiveTraffic({ ...activeRoute, maneuvers: guidanceNow.current.maneuvers }, same);
				refreshTimings(updated);
				trafficAt.current = Date.now();
				setActiveRoute(updated);
				drawRoute(updated.coords, updated.congestion);
			}
			setTrafficStale(trafficIsOld(trafficAt.current, Date.now()));
		};
		const timer = window.setInterval(check, activeRoute.offline ? 30000 : 120000);
		if (activeRoute.offline) window.addEventListener("online", check);
		return () => { cancelled = true; window.clearInterval(timer); window.removeEventListener("online", check); };
	}, [navActive, activeRoute, provider, pendingDest, routePreferences]);
	// The manoeuvre ahead and the ones after it, with what the voice needs to word them well.
	const guidanceSteps = useMemo<GuidanceStep[]>(() => maneuvers.slice(currentStep + 1, currentStep + 8).map((step, offset) => ({
		id: step.begin_shape_index,
		instruction: step.instruction,
		type: step.type,
		modifier: step.modifier,
		lengthM: (step.length ?? 0) * 1000,
		lanes: step.lanes,
		final: currentStep + 1 + offset === maneuvers.length - 1,
	})), [maneuvers, currentStep]);
	const guidance = useSpokenNavigation(guidanceSteps, distanceToNextM, navActive, vehicleSpeedMs);
	announceRef.current = guidance.announce;
	// A save damaged by a power cut: said once, until tapped away.
	const [seenProblems, setSeenProblems] = useState<readonly string[]>([]);
	const loadProblems = [drives.loadProblem, explore.loadProblem, pacman.loadProblem].filter((text): text is string => !!text && !seenProblems.includes(text));
	// Guidance driving past a stop's arrival counts as reaching it, however far from the road the place itself is.
	useEffect(() => {
		if (!navActive || !navStopsRef.current.length) return;
		const arrival = stopArrivalStep(maneuvers, navStopsRef.current.length, 0);
		if (arrival != null && currentStep >= arrival) finishNextStop(lastPosRef.current);
	}, [currentStep, maneuvers, navActive, finishNextStop]);
	useEffect(() => {
		if (reached) guidance.reachedStop(`You have reached your stop, ${shortName(reached.stop.name)}.`);
	}, [reached?.stop]); // eslint-disable-line
	// Spoken notices about the road ahead, each said once: closures and incidents as they come within range.
	const announcedAlerts = useRef(new Set<string>());
	useEffect(() => {
		if (!navActive) { announcedAlerts.current.clear(); return; }
		const alert = routeAlerts.find(item => (item.kind === "closure" || item.kind === "incident" || item.kind === "camera" || item.kind === "hazard") && !announcedAlerts.current.has(item.id) && (item.aheadM ?? 0) <= (item.kind === "camera" || item.kind === "hazard" ? Math.min(HAZARD_ALERT_M, 800) : 3000));
		if (!alert) return;
		announcedAlerts.current.add(alert.id);
		guidance.announce(alert.kind === "closure" ? "There is a road closure on your route." : alert.kind === "camera" || alert.kind === "hazard" ? `${alert.title} ahead.` : "There is a traffic incident ahead.");
	}, [routeAlerts, navActive]); // eslint-disable-line
	// Developer aid: braveSay("Turn left onto Papanui Rd") in the console speaks it the way guidance would.
	useEffect(() => { (window as unknown as { braveSay?: (text: string) => void }).braveSay = guidance.sample; }, [guidance.sample]);
	// ── Faster-route suggestions ───────────────────────────────────────────────
	// Every 90 s, ask for routes from where you are now; offer one only if it is a
	// different road that saves real time. Trips with added stops are skipped.
	const [fasterOffer, setFasterOffer] = useState<FasterRoute | null>(null);
	const dismissedFaster = useRef(new Set<string>());
	const announcedFaster = useRef<string | null>(null);
	useEffect(() => {
		if (!navActive) { setFasterOffer(null); dismissedFaster.current.clear(); announcedFaster.current = null; setDismissedAlerts(new Set()); }
	}, [navActive]);
	useEffect(() => {
		if (!navActive || provider !== "mapbox" || pendingDest || isRerouting) return;
		let cancelled = false;
		const check = async () => {
			const destination = navDestRef.current;
			const coords = coordsRef.current;
			if (!destination || !coords.length) return;
			// An offer from before a stop was added goes straight past it.
			if (navStopsRef.current.length) { setFasterOffer(null); return; }
			try {
				const routes = await getMapboxRoutes(lastPosRef.current, destination, [], true, navBuildingRef.current ?? undefined, fromHere());
				if (cancelled || coordsRef.current !== coords) return;
				const now = guidanceNow.current;
				const remaining = remainingSeconds(now.maneuvers, now.currentStep, now.timeToNextS);
				const offer = findFasterRoute(remaining, coordsRef.current.slice(Math.max(0, now.routePosition - 1)), routes);
				if (!offer || dismissedFaster.current.has(offer.key)) { setFasterOffer(null); return; }
				setFasterOffer(offer);
				if (announcedFaster.current !== offer.key && (now.distanceToNextM ?? Infinity) > 300) {
					announcedFaster.current = offer.key;
					announceRef.current(`A faster route is available. It is ${describeSaving(offer.savedSeconds)}.`);
				}
			} catch { /* Keep the current route; try again at the next check. */ }
		};
		const timer = window.setInterval(check, 90000);
		return () => { cancelled = true; window.clearInterval(timer); };
	}, [navActive, provider, pendingDest, isRerouting, routePreferences]);
	function handleSwitchFaster() {
		if (!fasterOffer) return;
		const { route } = fasterOffer;
		dismissedFaster.current.add(fasterOffer.key);
		startOnRoute(route);
	}
	// A quick-stop icon opens the Add stop panel already filtered; tapping the active one closes it again.
	function handleQuickStop(category: string | null) {
		if (!category) { setStopCategory(null); setOpenPanel(null); return; }
		setNavToolsOpen(true);
		setStopCategory(category);
		setOpenPanel("search");
	}
	function handleKeepRoute() {
		if (fasterOffer) dismissedFaster.current.add(fasterOffer.key);
		setFasterOffer(null);
	}
	// Simulated drives explore and play too, but are never filed as trips: they would fill the history, scores and streaks with
	// drives nobody made. (The dead-reckoning guesses during GPS gaps do not: they go straight to trackedPositionUpdate.)
	const simulatedPositionUpdate = useCallback(
		(pos: [number, number], bearing: number, speed: number, prov: RoutingProvider, trusted?: boolean) => {
			exploreFix(pos); pacmanFix(pos);
			return trackedPositionUpdate(pos, bearing, speed, prov, trusted);
		},
		[exploreFix, pacmanFix, trackedPositionUpdate],
	);
	const { startSimulation, stopSimulation } = useSimulation(
		coordsRef,
		activeRouteRef,
		simulatedPositionUpdate,
		setInstruction,
	);

	async function handleToggleProvider() {
		setProvider((p) => (p === "mapbox" ? "valhalla" : "mapbox"));
	}

	/** Works out the route to a place and shows it, to be accepted or not. False when something else was chosen (or the trip ended) meanwhile. */
	const handleSearchSelect = async (coords: [number, number], placeName: string, buildingCoords = coords, details?: PlaceDetails, { autoStart = false, via = [], resumed = false, quiet = false, about, sent }: SearchOptions = {}): Promise<boolean> => {
		// A passenger can search and choose a destination while the car is moving.
		const request = previews.start(quiet);
		if (!quiet) { setSelectingBuilding(buildingCoords); setRouteError(null); }
		const from = lastPosRef.current;
		const chosen: TripStop = { coords, name: placeName, building: buildingCoords };
		const added = [...via, chosen];
		const stops = navActive ? [...navStopsRef.current, ...added] : via;
		const end = navActive && navDestRef.current ? navDestRef.current : coords;
		const now = guidanceNow.current;
		const left = navActive ? remainingTrip(now.maneuvers, now.currentStep, now.distanceToNextM, now.timeToNextS) : undefined;
		// The name of a spot on the map, the opening hours and the photo are looked up beside the route, never before it.
		const token = process.env.MAPBOX_TOKEN;
		const found = about ?? Promise.resolve({ placeName: undefined, details });
		const more = found.then(place => place.details?.mapboxId && token ? fullPlaceDetails(place.details, token) : place.details);
		const fillIn = (place: { placeName?: string; details?: PlaceDetails }) => {
			const preview = pendingDestRef.current;
			if (preview?.coords === coords) showPreview({ ...preview, placeName: place.placeName ?? preview.placeName, details: place.details ?? preview.details });
			if (!place.placeName) return;
			chosen.name = place.placeName;
			// Already on the way there.
			if (navDestRef.current === coords) navDestNameRef.current = place.placeName;
			else if (navStopsRef.current.includes(chosen)) setStops([...navStopsRef.current]);
			else return;
			keepTrip();
		};
		try {
			const routes = await getRoutes(from, end, provider, stops.map(stop => stop.coords), navActive ? navBuildingRef.current ?? undefined : buildingCoords, fromHere());
			if (!request.current()) return false;
			const route = routes[0];
			if (!route.maneuvers.length) throw new Error("No drivable route was found.");
			// The route kept from before the car was switched off is already on screen, and knows more than one worked out without signal.
			if (route.offline && resumed && pendingDestRef.current?.resumed) return true;
			drawRoute(route.coords, route.congestion);
			showPreview({ coords, buildingCoords, placeName, details, ...summarizeManeuvers(route.maneuvers), action: navActive ? "stop" : "destination", route, routes, stops, added, sent, from, end, left, autoStart, resumed });
			void found.then(fillIn);
			void more.then(full => fillIn({ details: full }));
			return true;
		} catch (cause) {
			// Nobody is waiting for this one any more.
			if (!request.current()) return false;
			throw cause;
		} finally {
			request.done();
		}
	};
	// For the map's tap handlers, which would otherwise be taken off and put back at every fix, ending a press that is being held.
	const handleSearchSelectRef = useRef(handleSearchSelect);
	handleSearchSelectRef.current = handleSearchSelect;
	const chooseRouteRef = useRef<(coords: [number, number][]) => void>(() => {});
	chooseRouteRef.current = (coords) => {
		const route = pendingDest?.routes.find(item => item.coords === coords);
		if (!pendingDest || !route) return;
		// Choosing one stops the countdown, as it does on the card.
		showPreview({ ...pendingDest, route, ...summarizeManeuvers(route.maneuvers), autoStart: false });
		drawRoute(route.coords, route.congestion);
	};

	useEffect(() => {
		const map = mapRef.current;
		if (!mapLoaded || !map) return;

		// Shared by a tap (parked) and a press-and-hold (also while navigating).
		const pickLocation = async (lngLat: mapboxgl.LngLat, point: mapboxgl.Point) => {
			try {
				const coords: [number, number] = [lngLat.lng, lngLat.lat];
				const features = map.queryRenderedFeatures([
					[point.x - 18, point.y - 18],
					[point.x + 18, point.y + 18],
				]).filter(feature => !isLookLayer(feature.layer?.id));
				const poi = map.queryRenderedFeatures([[point.x - 18, point.y - 18], [point.x + 18, point.y + 18]], { target: { featuresetId: "poi", importId: "basemap" } }).find(feature => typeof feature.properties?.name === "string" && feature.geometry.type === "Point");
				const selected = poi && poi.geometry.type === "Point" ? { coords: poi.geometry.coordinates as [number, number], placeName: String(poi.properties.name) } : destinationFromFeatures(features, coords);
				const place = selected?.coords ?? coords;
				const about = reverseGeocodeDestination(place, selected?.placeName).then(lookup => {
					const samePlace = !selected || sameBusinessName(lookup.placeName, selected.placeName);
					return samePlace ? { placeName: lookup.placeName, details: lookup.details } : {};
				});
				await handleSearchSelectRef.current(place, selected?.placeName ?? "Dropped pin", coords, undefined, { about });
			} catch (cause) {
				setRouteError(
					cause instanceof Error ? cause.message : "Could not calculate route.",
				);
			}
		};

		// A tap sets a destination only while parked, so a stray touch on the
		// move does nothing.
		let ignoreClickUntil = 0;
		// Touches on or near the controls, or in the gaps between them, are not meant for the map.
		const onUsableMap = (point: mapboxgl.Point) => {
			const container = map.getContainer();
			const bounds = container.getBoundingClientRect();
			return isUsableMapPoint(bounds.left + point.x, bounds.top + point.y, container);
		};
		const handleMapClick = (event: mapboxgl.MapMouseEvent) => {
			// Only the primary button picks a place; right and middle clicks do nothing.
			if (event.originalEvent.button !== 0) return;
			// With a menu open, a tap on the map just closes it and carries on; it never picks a place.
			if (menuRef.current.open) { menuRef.current.close(); return; }
			if (isDriving || Date.now() < ignoreClickUntil) return;
			if (!onUsableMap(event.point)) return;
			const tapped = alternativeAt(event.point);
			if (tapped) { chooseRouteRef.current(tapped); return; }
			// With the travel heat map showing, a tap on one of its roads asks what has played there.
			const { x, y } = event.point;
			if (map.getLayer(HEATMAP_LAYER_ID) && map.queryRenderedFeatures([[x - 14, y - 14], [x + 14, y + 14]], { layers: [HEATMAP_LAYER_ID] }).length) {
				setRoadSongs(songsAt(readPlays(localStorage), tripsRef.current, [event.lngLat.lng, event.lngLat.lat]));
				return;
			}
			void pickLocation(event.lngLat, event.point);
		};

		// Press and hold picks the location under the finger. During navigation
		// it adds a stop, and works while moving because it is deliberate.
		let holdTimer = 0;
		let holdStart: mapboxgl.Point | null = null;
		const cancelHold = () => {
			window.clearTimeout(holdTimer);
			holdTimer = 0;
		};
		const startHold = (event: mapboxgl.MapMouseEvent | mapboxgl.MapTouchEvent) => {
			cancelHold();
			if ("points" in event && event.points.length > 1) return;
			if (!("points" in event) && event.originalEvent.button !== 0) return;
			if (menuRef.current.open) return;
			if (isDriving && !navActive) return;
			const { lngLat, point } = event;
			if (!onUsableMap(point)) return;
			holdStart = point;
			holdTimer = window.setTimeout(() => {
				holdTimer = 0;
				ignoreClickUntil = Date.now() + 800;
				void pickLocation(lngLat, point);
			}, 650);
		};
		const moveHold = (event: mapboxgl.MapMouseEvent | mapboxgl.MapTouchEvent) => {
			if (holdTimer && holdStart && event.point.dist(holdStart) > 12) cancelHold();
		};

		map.on("click", handleMapClick);
		map.on("mousedown", startHold);
		map.on("touchstart", startHold);
		map.on("mousemove", moveHold);
		map.on("touchmove", moveHold);
		for (const end of ["mouseup", "touchend", "touchcancel", "dragstart"] as const)
			map.on(end, cancelHold);
		return () => {
			cancelHold();
			map.off("click", handleMapClick);
			map.off("mousedown", startHold);
			map.off("touchstart", startHold);
			map.off("mousemove", moveHold);
			map.off("touchmove", moveHold);
			for (const end of ["mouseup", "touchend", "touchcancel", "dragstart"] as const)
				map.off(end, cancelHold);
		};
	}, [mapLoaded, mapRef, isDriving, navActive]);

	// Fit the route preview once the confirmation card is on screen, so the
	// route fills the space actually left between the cards and the dock.
	const previewCoords = pendingDest ? pendingDest.routes : null;
	useEffect(() => {
		const routes = pendingDest ? pendingDest.routes.filter(route => route !== pendingDest.route).map(route => route.coords) : [];
		drawAlternatives(routes);
		return () => drawAlternatives([]);
	}, [pendingDest, mapLoaded]);
	useEffect(() => {
		if (!previewCoords) return;
		const frame = requestAnimationFrame(() => showOverview(previewCoords.flatMap(route => route.coords)));
		return () => cancelAnimationFrame(frame);
	}, [previewCoords]);

	// ── Saved and frequent destinations ────────────────────────────────────────
	useEffect(() => {
		if (openPanel !== "search") setPlaceSlot(null);
	}, [openPanel]);
	function handleQuickDestination(coords: [number, number], placeName: string, buildingCoords?: [number, number]) {
		setOpenPanel(null);
		handleSearchSelect(coords, placeName, buildingCoords).catch((cause) =>
			setRouteError(
				cause instanceof Error ? cause.message : "Could not calculate route.",
			),
		);
	}
	const family = usePhoneSync({
		saved: savedPlaces, favourites, trips: drives.trips, tripsLoaded: drives.loaded, profiles,
		profileName: activeProfile.name, inService, name: (point) => tripName(point),
		onPlacesChanged: () => { setSavedPlaces(readSavedPlaces()); setFavourites(readFavourites()); },
		readTrip: () => navActive && navDestNameRef.current ? { destination: navDestNameRef.current, etaMs: Date.now() + remainingSeconds(maneuvers, currentStep, timeToNextS) * 1000 } : null,
	});
	const serviceReminders = useServiceReminders(family?.carDistanceM ?? null);
	// In service mode the phone keeps the owner's stats and explored map, not the garage's empty ones. It still sees where the car is.
	const tripName = useTripNames(drives.trips, savedPlaces, favourites, process.env.MAPBOX_TOKEN);
	useStatsSync(drives.loaded && !inService, () => {
		const open = drives.openTrip();
		// The phone says when the car will show what is sent to it, and a car on an older version waits for the trip to end.
		return { ...carStats(activeProfile.name, withOpenTrip(drives.trips, open), explore.stats, pacman.stats, Date.now(), family, tripName, open?.id, drives.earlier), offersOnTrip: true };
	});
	// Only a real position (or the preview's), never a guess.
	useLocationSync(() => gpsStatus === "fix" || previewMode ? { lng: lastPosRef.current[0], lat: lastPosRef.current[1], heading: lastBearingRef.current } : null);
	useFogSync(() => inService ? null : explore.fogVersion(), explore.fogMap);
	// A trip that was under way when the car was switched off is offered again, and starts by itself unless cancelled. It waits for a
	// real position. Doing anything else with destinations first drops it.
	const tripToResume = useRef(tripAtStart());
	// With no route to be had yet (no network), a card says what is being waited for, and it is tried again quietly.
	const [waitingTrip, setWaitingTrip] = useState<{ trip: SavedTrip } | null>(null);
	// The route it was on, which carries on where the car is still beside it, signal or not.
	const savedRoute = useRef<SavedRoute | null>(null);
	const [routeRead, setRouteRead] = useState(!tripToResume.current);
	useEffect(() => { if (!routeRead) void readRouteFile().then(text => { savedRoute.current = parseRoute(text); setRouteRead(true); }); }, []);
	// A destination sent from the phone is offered once the car knows where it is and nothing else is going on. During a trip it goes on a
	// small card, and only becomes a stop once the driver has seen the detour and tapped Add stop.
	const phonePlace = useRemoteDestination({
		ready: mapLoaded && (gpsStatus === "fix" || previewMode) && !navActive && !pendingDest && !routeBusy && !selectingBuilding && openPanel === null && !tripToResume.current && !waitingTrip,
		onTrip: navActive,
		offer: async ({ id, coords, name, stops }, { autoStart, quiet }) => {
			if (!quiet) setArrivedAt(null);
			try {
				return await handleSearchSelect(coords, name, coords, undefined, { autoStart, via: stops, sent: id, quiet });
			} catch (cause) {
				if (noRoadThere(cause)) setRouteError(`Could not get to ${shortName(name)}. No drivable route was found.`);
				throw cause;
			}
		},
	});
	function addSentPlace({ id, coords, name, stops }: RemoteDestination) {
		setOpenPanel(null);
		handleSearchSelect(coords, name, coords, undefined, { via: stops, sent: id }).catch(cause => setRouteError(cause instanceof Error ? cause.message : "Could not calculate route."));
	}
	async function resumeTrip(trip: SavedTrip, quiet: boolean) {
		// Switched off on arrival: there is nothing left to drive.
		if (!trip.stops.length && distanceKm(lastPosRef.current, trip.coords) < 0.15) {
			recordFrequentPlace(trip.name, trip.coords, trip.buildingCoords);
			setWaitingTrip(null);
			forgetTrip();
			return;
		}
		const from = lastPosRef.current;
		const route = savedRoute.current && pickUpRoute(savedRoute.current, trip, from, lastBearingRef.current);
		if (route) {
			drawRoute(route.coords, route.congestion);
			showPreview({ coords: trip.coords, buildingCoords: trip.buildingCoords, placeName: trip.name, ...summarizeManeuvers(route.maneuvers), action: "destination", route, routes: [route], stops: trip.stops, added: [], from, end: trip.coords, autoStart: true, resumed: true });
		}
		try {
			// With the kept route on screen this is only to have today's traffic, if it comes before setting off.
			await handleSearchSelect(trip.coords, trip.name, trip.buildingCoords, undefined, { autoStart: true, via: trip.stops, resumed: true, quiet: quiet || !!route });
		} catch (cause) {
			if (route) return;
			if (!noRoadThere(cause)) { setWaitingTrip({ trip }); return; }
			setWaitingTrip(null);
			setRouteError(`Could not carry on to ${shortName(trip.name)}. No drivable route was found.`);
		}
	}
	const chosenElsewhere = navActive || !!pendingDest || routeBusy || !!selectingBuilding;
	useEffect(() => {
		const trip = tripToResume.current;
		if (!trip) return;
		if (chosenElsewhere) { tripToResume.current = null; return; }
		// Not for the whole map: with no signal that may never come, and the route is drawn when it does.
		// Its countdown must not run behind the opening picture, where it can be neither seen nor stopped.
		if (!splashGone || !carReady || !routeRead || !(gpsStatus === "fix" || previewMode)) return;
		tripToResume.current = null;
		void resumeTrip(trip, false);
	}, [splashGone, carReady, routeRead, gpsStatus, previewMode, chosenElsewhere]);
	useEffect(() => {
		if (!waitingTrip) return;
		if (chosenElsewhere) { setWaitingTrip(null); return; }
		// Not while somebody is typing another destination: this one would start in the middle of it.
		if (openPanel === "search") return;
		const again = () => { stop(); void resumeTrip(waitingTrip.trip, true); };
		const timer = window.setTimeout(again, 10000);
		window.addEventListener("online", again);
		const stop = () => { window.clearTimeout(timer); window.removeEventListener("online", again); };
		return stop;
	}, [waitingTrip, chosenElsewhere, openPanel]);
	function cancelWaitingTrip() {
		previews.cancel();
		forgetTrip();
		setWaitingTrip(null);
	}
	function handleSetPlace(slot: PlaceTarget) {
		setPlaceSlot(slot);
		setOpenPanel("search");
	}

	/** Drives this route, with these stops still to come, and keeps the trip in case the car is switched off. */
	function setOff(route: NormalizedRoute, stops: TripStop[]) {
		setStops(stops);
		setStopDraft(null);
		startOnRoute(route);
		keepTrip();
	}

	function handleConfirmNav() {
		if (!pendingDest) return;
		const { action, route, from, added, sent } = pendingDest;
		// Something else being looked up is not wanted now.
		previews.cancel();
		showPreview(null);
		setOpenPanel(null);
		setNavToolsOpen(false);
		const fits = routeStillFits(route, pendingDest.stops.length, from, lastPosRef.current, lastSpeedRef.current, lastBearingRef.current);
		if (action === "stop") {
			// A stop reached while the preview was on screen is not put back, and the order may have been changed under it.
			const stops = [...navStopsRef.current, ...added];
			const sameTrip = pendingDest.end === navDestRef.current && stops.length === pendingDest.stops.length && stops.every((stop, index) => stop === pendingDest.stops[index]);
			if (!fits || !sameTrip) { void addStopFromHere(stops, sameTrip ? route : null, sent); return; }
			stopSimulation();
			setOff(route, stops);
			if (sent) phonePlace.settle(sent);
		} else {
			stopSimulation();
			navDestRef.current = pendingDest.coords;
			navBuildingRef.current = pendingDest.buildingCoords;
			navDestNameRef.current = pendingDest.placeName;
			setArrivedAt(null);
			setReached(null);
			setNavActive(true);
			setOff(route, pendingDest.stops);
			if (sent) phonePlace.settle(sent);
			// The car has been driving away from where this route starts.
			if (!fits) void handleOffRoute({ first: false });
		}
		if (previewMode && gpsStatus !== "fix") startSimulation(provider);
	}

	/**
	 * Adds a stop when the route shown for it no longer starts where the car is: asks for one that does, and stays on the old route until
	 * it comes. The stop goes on the trip together with the route that visits it, never before. With no answer, the route shown (if it is
	 * still for the same trip) is taken after all: it goes by the stop, and leaving it asks for another.
	 */
	async function addStopFromHere(stops: TripStop[], shown: NormalizedRoute | null, sent?: string) {
		if (!navDestRef.current) return;
		const change = stopChanges.start();
		reroutes.cancel();
		drawRoute(coordsRef.current, activeRoute?.congestion);
		resumeFollowing();
		const before = navStopsRef.current;
		let route = shown;
		try { route = await routeFromHere(navDestRef.current, stops, navBuildingRef.current ?? undefined); } catch { /* The one shown will have to do. */ }
		if (!change.current()) return;
		change.done();
		if (route) {
			setOff(route, withoutReached(stops, before, navStopsRef.current));
			if (sent) phonePlace.settle(sent);
		} else setRouteError("Could not add the stop. Keeping your current route.");
	}

	function handleCancelSearch() {
		if (pendingDest?.resumed) forgetTrip();
		// During a trip its card comes back instead, with Later and Dismiss.
		if (pendingDest?.sent && !navActive) phonePlace.settle(pendingDest.sent);
		previews.cancel();
		showPreview(null);
		if (navActive) {
			drawRoute(coordsRef.current, activeRoute?.congestion);
			resumeFollowing();
		} else {
			clearRoute();
			handleLocate();
		}
	}

	// ── Changing the order of the stops ────────────────────────────────────────
	/** The stops still to come, and the destination last. */
	const placesToCome = (end: [number, number]): TripStop[] => [...navStopsRef.current, { coords: end, name: navDestNameRef.current ?? "your destination", building: navBuildingRef.current ?? undefined }];
	function openStops() {
		if (!navDestRef.current) return;
		setOpenPanel(null);
		setReached(null);
		setStopDraft(placesToCome(navDestRef.current));
	}
	function closeStops() {
		setStopDraft(null);
		resumeFollowing();
	}
	function skipStop() {
		if (navDestRef.current && navStopsRef.current[0] === passedStop) void changeStops(placesToCome(navDestRef.current).slice(1));
	}
	/** Drives from here by way of these places instead, the destination last. */
	async function changeStops(places: TripStop[]) {
		if (!places.length) return;
		const stops = places.slice(0, -1);
		const end = places[places.length - 1];
		const before = navStopsRef.current;
		const change = stopChanges.start();
		reroutes.cancel();
		setRouteError(null);
		try {
			const route = await routeFromHere(end.coords, stops, end.building);
			if (!change.current() || !navDestRef.current) return;
			navDestRef.current = end.coords;
			navBuildingRef.current = end.building ?? end.coords;
			navDestNameRef.current = end.name;
			setOff(route, withoutReached(stops, before, navStopsRef.current));
		} catch {
			if (change.current()) setRouteError("Could not change the stops. Keeping your current route.");
		} finally {
			change.done();
		}
	}

	const handleEndNavigation = useCallback((arrived: boolean) => {
		// A visit counts once the car is there (or was parked nearby and the route ended by hand), not when the route is started.
		const end = navDestRef.current;
		if (end && (arrived || distanceKm(lastPosRef.current, end) < 0.5)) recordFrequentPlace(navDestNameRef.current ?? "", end, navBuildingRef.current ?? undefined);
		forgetTrip();
		// Nothing still being worked out is for a trip that is over.
		previews.cancel();
		stopChanges.cancel();
		reroutes.cancel();
		setRouteError(null);
		setActiveRoute(null);
		stopSimulation();
		resetNavigation();
		endRoute();
		if (previewMode && gpsStatus !== "fix") {
			setVehicleSpeedMs(0);
			setDrivingState("parked");
			lastSpeedRef.current = 0;
		}
		setNavActive(false);
		setNavToolsOpen(false);
		showPreview(null);
		simIndexRef.current = 0;
		navDestRef.current = null;
		navDestNameRef.current = null;
		setNearRouteEnd(false);
		setTrafficStale(false);
		setStops([]);
		setStopDraft(null);
		setReached(null);
		clearRoute();
		resumeFollowing();
		smoothLocate();
	}, [
		clearRoute,
		smoothLocate,
		resetNavigation,
		endRoute,
		resumeFollowing,
		stopSimulation,
		previewMode,
		gpsStatus,
	]);

	// ── Arrival ────────────────────────────────────────────────────────────────
	// The last maneuver is the arrival itself: finish when it becomes current,
	// or when the car is within a few metres of it (real GPS rarely lands on the
	// exact final point).
	useEffect(() => {
		if (!navActive || maneuvers.length < 2) return;
		const last = maneuvers.length - 1;
		// "Near the end" is judged by straight-line distance as well as by the
		// distance along the route.
		const arrived =
			currentStep >= last ||
			(currentStep === last - 1 &&
				(nearRouteEnd || (distanceToNextM != null && distanceToNextM <= 25)));
		if (!arrived) return;
		const name = navDestNameRef.current;
		guidance.finish(`You have arrived${name ? ` at ${name.split(",")[0]}` : ""}.`);
		handleEndNavigation(true);
		setArrivedAt(name ?? "your destination");
	}, [currentStep, distanceToNextM, nearRouteEnd, maneuvers.length, navActive, handleEndNavigation]);
	useEffect(() => {
		if (!arrivedAt) return;
		const timer = window.setTimeout(() => setArrivedAt(null), 20000);
		return () => window.clearTimeout(timer);
	}, [arrivedAt]);

	// The heading-up / north-up button. Out at the globe it first brings the camera down to the car (turning the view there would snap
	// the camera to the car at once), and during the flight it waits.
	function handleViewButton() {
		if (showcase.approachIfAway(true)) { resumeFollowing(); return; }
		if (showcase.cameraAway()) return;
		toggleOrientation(lastBearingRef.current, lastPosRef.current, smoothLocate);
	}

	function handleLocate() {
		// On the globe, or far from the car in an overview, the locate button flies to the car. Either way it follows the car from then on.
		const flying = showcase.approachIfAway(true);
		resumeFollowing();
		if (!flying) smoothLocate();
	}

	// The turning globe at start and when idle; down to the car when destinations are used or the car moves.
	const showcase = useGlobeShowcase({
		mapRef, mapLoaded: carReady,
		enabled: globeIdle,
		hasPosition: previewMode || start.known || gpsStatus === "fix",
		startAtCar: start.known,
		positionRef: lastPosRef, bearingRef: lastBearingRef, mapOffset, cameraTransitionRef,
		paddingHold, paddingAt: cameraPadding.paddingAt, refreshPadding: cameraPadding.refresh, blendToCar: smoothLocate,
		wantsLocal: wantsLocation({ driving: isDriving, navigating: navActive, destinationPending: !!pendingDest, searchOpen: openPanel === "search", routing: routeBusy, choosingBuilding: !!selectingBuilding }),
		parked: !isDriving && !navActive && !pendingDest && !arrivedAt && openPanel === null && !routeBusy && !selectingBuilding && !dockEditing && !profilesOpen,
	});

	// The camera comes back to following (the automatic return after browsing, say) while it is out at the globe: fly down to the car.
	const previousCameraMode = useRef(cameraMode);
	useEffect(() => {
		const was = previousCameraMode.current;
		previousCameraMode.current = cameraMode;
		if (cameraMode === "following" && was !== "following") showcase.approachIfAway(true);
	}, [cameraMode]);

	// ── Speed signs ────────────────────────────────────────────────────────────
	// Show your speed whenever the position is real or being estimated along the route. The posted
	// limit comes from the route while you are on it, otherwise from the road under the car.
	const showSpeed = gpsStatus === "fix" || estimating || (previewMode && navActive);
	// Judged against the road itself, not the nearest vertex: vertices can be a hundred metres apart on a straight.
	const onRouteNow = navActive && showSpeed && !!activeRoute && activeRoute.coords.length > 1 && locateOnRoute(activeRoute.coords, routeDistances(activeRoute.coords), lastPosRef.current, routeHintRef.current).offsetM < 30;
	// Off a route (free driving, or straying from the route) the limit comes from matching the recent GPS track to the road.
	const online = useOnline();
	const freeLimit = useFreeDriveLimit(online && gpsStatus === "fix" && !onRouteNow, process.env.MAPBOX_TOKEN);
	freeLimitFixRef.current = freeLimit.recordFix;
	const signState = speedSignState(vehicleSpeedMs, onRouteNow ? limitAt(activeRoute?.speedLimits, routePosition, true) : freeLimit.limit);
	// The signs read the latest values from a feed, so the dock they sit on is not redrawn on every fix.
	const speedFeed = useRef(createSpeedSignsFeed()).current;
	const speedSimulated = gpsStatus !== "fix" && !estimating;
	useLayoutEffect(() => { speedFeed.publish({ state: signState, estimated: estimating, simulated: speedSimulated }); });
	const speedOverlay = useMemo(() => <LiveSpeedSigns feed={speedFeed} />, [speedFeed]);
	// The smooth-driving score counts time over the posted limit, where the route says what it is.
	driveLimitRef.current = () => signState.limit?.kind === "limit" ? signState.limit.speed / (signState.limit.unit === "mph" ? 2.23694 : 3.6) : null;

	const nextStopStep = navStops.length ? stopArrivalStep(maneuvers, navStops.length, 0) : undefined;
	const toNextStop = nextStopStep == null ? null : remainingTrip(maneuvers.slice(0, nextStopStep), currentStep, distanceToNextM, timeToNextS);
	// The stop the manoeuvre ahead arrives at: one still to come, or the one just reached while the route has not moved past it.
	const aheadStopIndex = stopAtStep(maneuvers, navStops.length, currentStep + 1);
	const aheadStopName = aheadStopIndex != null ? navStops[aheadStopIndex].name : reached?.stop.name;
	const stopsOpen = stopDraft !== null;
	// The whole trip on screen, so each numbered pin can be matched to its row. Fitted once the list is there, so it is not hidden under it.
	useEffect(() => {
		if (!stopsOpen) return;
		const frame = requestAnimationFrame(() => showOverview(coordsRef.current));
		return () => cancelAnimationFrame(frame);
	}, [stopsOpen]);
	const stopsChanged = !!stopDraft && (stopDraft.length !== navStops.length + 1 || navStops.some((stop, index) => stopDraft[index] !== stop));

	// One banner at a time, most urgent first. A closure on the route always shows; otherwise nothing
	// competes with a turn that is close, and a faster-route offer waits until the road is clear.
	const searching = openPanel === "search";
	const bannerRoom = navActive && !pendingDest && !stopsOpen;
	const turnClose = distanceToNextM != null && distanceToNextM <= 300;
	const urgentAlert = routeAlerts.some(alert => alert.severity === "error");
	const showFasterOffer = bannerRoom && !searching && !!fasterOffer && !turnClose && !urgentAlert;
	// Not while its stop is being added: a second tap would add it twice.
	const sentPlace = bannerRoom && !searching && !changingStops ? phonePlace.card : null;
	const showAlertBanner = bannerRoom && routeAlerts.length > 0 && (urgentAlert || (!turnClose && !searching)) && !showFasterOffer;

	// Made again only when it changes: a new one at every fix would redraw the whole dock it sits on.
	const { readAloud } = guidance;
	const messageCard = useMemo(() => !inService && !phoneOpen ? <MessageCard quiet={isDriving} onRead={readAloud} onOpenList={openPhone} /> : undefined, [inService, phoneOpen, isDriving, readAloud, openPhone]);

	return (
		<Box
			sx={{
				height: "100vh",
				width: "100vw",
				position: "fixed",
				inset: 0,
				display: "flex",
				flexDirection: "column",
				bgcolor: "background.default",
				overflow: "hidden",
			}}
		>
				<Box
					data-top-overlay
					sx={{
						position: "absolute",
						top: 0,
						left: 0,
						right: 0,
						pt: "16px", pb: "16px", pl: `${insetLeft}px`, pr: `${insetRight}px`,
						pointerEvents: "none",
						"& > *": { pointerEvents: "auto" },
						zIndex: 10,
						display: "grid",
						// As wide as the screen allows and no wider, however long a name on one of the cards is.
						gridTemplateColumns: "minmax(0, 1fr)",
						gap: 2,
					}}
				>
					{!clearView && <Box
						// Pulls the status bar out to the screen edges, past the overlay's own padding.
						sx={{ m: `-16px -${insetRight}px 0 -${insetLeft}px` }}
					>
						<StatusBar
							gpsStatus={gpsStatus}
							estimating={estimating}
							previewMode={previewMode}
							driving={navActive || isDriving}
							noteSlot={updateNoteSlot}
							onProfile={inService ? noop : openProfiles}
							// The Messages button sits in the map buttons; while navigating those are tucked away, so the status bar has one.
							onPhone={inService || !(navActive && !navToolsOpen) ? undefined : togglePhone}
						/>
						{!inService && <PhoneNotificationsPanel open={phoneOpen} onClose={closePhone} quiet={isDriving} onRead={guidance.readAloud} />}
						{!inService && <ProfileSwitcher open={profilesOpen} onClose={closeProfiles} lockSwitch={navActive || isDriving} lockEdit={isDriving} />}
					</Box>}
					<Box ref={setUpdateNoteSlot} sx={{ order: navActive ? 2 : 0, "&:empty": { display: "none" } }} />
					{/* Floats over the map just below the top bar, so nothing else moves when a discovery is announced. */}
					<Box sx={{ position: "absolute", top: "100%", left: insetLeft, right: insetRight, pointerEvents: "none" }}>
						{/* Service mode and the WOF reminders float over the map under the buttons, so nothing moves when they show. */}
						{!clearView && <Box sx={{ display: "grid", gap: 1, justifyItems: "center", mt: 1, px: 2, pointerEvents: "none", "& > *": { pointerEvents: "auto" } }}>
							{inService && <ServiceBanner distanceM={serviceLog.distanceM} isDriving={isDriving} />}
							<ServiceSummary />
							{!inService && <ServiceDueNotice reminders={serviceReminders} show={!navActive && !isDriving} />}
						</Box>}
						<DiscoveryNotices notices={[...explore.notices, ...pacman.notices, ...drives.notices]} onDismiss={(key) => { explore.dismissNotice(key); pacman.dismissNotice(key); drives.dismissNotice(key); }} />
						{/* The smooth-driving score is always on (unless switched off in Settings → Trips); the game modes add theirs below it. */}
						<Box sx={{ position: "absolute", top: 0, left: 0, mt: 1, display: "grid", gap: 1, justifyItems: "start", pointerEvents: "none" }}>
							{smoothHud && <DriveHud mode="smooth" live={drives.live} race={null} flash={drives.flash} />}
							{gameMode === "pacman" && <PacmanHud stats={pacman.stats} />}
							{gameMode === "ghost" && <DriveHud mode="ghost" live={drives.live} race={drives.race} flash={drives.flash} />}
						</Box>
					</Box>
					{navActive && (
						<NavigationCard
							maneuvers={maneuvers}
							currentStep={currentStep}
							distanceToNextM={distanceToNextM}
							timeToNextS={timeToNextS}
							isDriving={isDriving}
							onRepeat={guidance.speak}
							listContainer={turnsSlot}
							stop={aheadStopName ? { name: aheadStopName, mark: aheadStopIndex == null ? "reached" : aheadStopIndex + 1 } : undefined}
						/>
					)}
					<Box ref={setTurnsSlot} sx={{ display: "contents" }} />
					{!clearView && <Box component="nav" id="navigation-options" aria-label="Map controls" sx={{ display: navActive && !navToolsOpen ? "none" : "flex", alignItems: "center", gap: 1, position: "relative", zIndex: 20, order: navActive ? 1 : 0, "& .map-action": { minWidth: "var(--map-target)", minHeight: 96, bgcolor: (theme: Theme) => alpha(theme.palette.background.paper, 0.92), border: "1px solid", borderColor: "divider", boxShadow: 6, borderRadius: 3, "&:hover": { bgcolor: (theme: Theme) => alpha(theme.palette.background.paper, 0.92) } }, "--map-target": "clamp(76px, 8vw, 88px)", }}>
				<MapControls
						gpsStatus={gpsStatus}
					gamesPanel={<GameModesPanel mode={gameMode} onModeChange={setGameMode} panels={{ fog: <ExplorePanel stats={explore.stats} home={savedPlaces.home?.coords} shareAround={explore.shareAround} onReset={explore.reset} isDriving={isDriving} />, pacman: <PacmanPanel stats={pacman.stats} regrow={pacmanRegrow} onRegrowChange={setPacmanRegrow} ghosts={pacmanGhosts} onGhostsChange={setPacmanGhosts} sound={pacmanSound} onSoundChange={setPacmanSound} onReset={pacman.reset} isDriving={isDriving} playing={gameMode === "pacman"} />, ghost: <GhostPanel trips={drives.trips} playing={gameMode === "ghost"} /> }} />}
					settingsLocked={inService}
					servicePanel={<ServicePanel reminders={serviceReminders} isDriving={isDriving || navActive} onStarted={() => setOpenPanel(null)} />}
					tripsPanel={<TripsPanel trips={drives.trips} earlier={drives.earlier} loaded={drives.loaded} onReset={drives.reset} isDriving={isDriving} showScore={smoothHud} onShowScoreChange={setSmoothHud} />}
					// The rest of the route, for searching along it: copied only while Add stop is open, not on every GPS fix.
					route={navActive && openPanel === "search" ? coordsRef.current.slice(Math.max(0, routePosition - 1)) : undefined}
					routePreferences={routePreferences}
					stopCategory={stopCategory}
					onStopCategoryChange={setStopCategory}
					showTraffic={showTraffic}
					onShowTrafficChange={setShowTraffic}
					showHeatmap={showHeatmap}
					onShowHeatmapChange={setShowHeatmap}
					onRoutePreferencesChange={setRoutePreferences}
                    panel={openPanel === "search" || openPanel === "settings" ? openPanel : null}
                    setPanel={setOpenPanel}
					cameraMode={cameraMode}
					orientation={orientation}
					hasRoute={maneuvers.length > 0}
					currentPosition={lastPosRef.current}
					mapboxToken={process.env.MAPBOX_TOKEN}
					onOverview={() => showOverview(coordsRef.current)}
					onToggleOrientation={handleViewButton}
					onSearchSelect={
						placeSlot
							? async (coords, placeName, buildingCoords) => {
									if (placeSlot === "favourite") setFavourites(addFavourite(placeName, coords, buildingCoords));
									else setSavedPlaces(savePlace(placeSlot, placeName, coords, buildingCoords));
									setOpenPanel("settings");
								}
							// The search stays open with the message, rather than closing as if the place had been taken.
								: async (coords, placeName, buildingCoords, details) => { if (!await handleSearchSelect(coords, placeName, buildingCoords, details)) throw new Error("The route was interrupted. Try again."); }
					}
					searchTitle={placeSlot ? (placeSlot === "home" ? "Set Home address" : placeSlot === "work" ? "Set Work address" : "Add a favourite") : undefined}
					onSetPlace={navActive ? undefined : handleSetPlace}
					savedPlaces={savedPlaces}
					favourites={favourites}
					onPlaceMarker={target => {
						if (typeof target === "string") setSavedPlaces(setPlaceMarker(target, nextMarker(savedPlaces[target]?.marker ?? defaultMarker(target))));
						else setFavourites(setFavouriteMarker(target.favourite, nextMarker(favourites.find(item => item.id === target.favourite)?.marker)));
					}}
					onRemoveFavourite={id => setFavourites(removeFavourite(id))}
					onGoToPlace={navActive ? undefined : handleQuickDestination}
					hazardAlerts={hazardAlerts}
					onCustomiseDock={() => setDockEditing(true)}
					showClouds={showClouds}
					showNight={showNight}
					mapLook={mapLook}
					onMapLookChange={setMapLook}
					mapCar={mapCar}
					onMapCarChange={setMapCar}
					playingPacman={gameMode === "pacman"}
					mapDetail={mapDetail}
					onMapDetailChange={setMapDetail}
					globeIdle={globeIdle}
					onGlobeIdleChange={setGlobeIdle}
					onShowNightChange={setShowNight}
					onShowCloudsChange={setShowClouds}
					dockSide={dockSide}
					onDockSideChange={setDockSide}
					onHazardAlertsChange={setHazardAlerts}
					voiceEngine={guidance.engine}
					onVoiceEngineChange={guidance.setEngine}
					onTestVoice={guidance.test}
					onTestAlert={guidance.testAlert}
					onTestMessage={guidance.testMessage}
					onCancelRouting={() => previews.cancel()}
					onLocate={handleLocate}
					isNavActive={navActive}
					provider={provider}
					onToggleProvider={handleToggleProvider}
					isDriving={isDriving}
					quickStops={navActive ? <QuickStops selected={openPanel === "search" ? stopCategory : null} onSelect={handleQuickStop} /> : undefined}
					extraActions={<>{!inService && <MessagesButton open={phoneOpen} onClick={togglePhone} />}<DriveButton className="map-action" color="inherit" aria-label="Clear view: hide the controls" onClick={enterClearView}><VisibilityOffRounded /></DriveButton></>}
				/>
					</Box>}

					{(routeBusy || changingStops || (isRerouting && !rerouteFailed)) && (
						<Alert severity="info" sx={{ fontSize: 28, order: 2 }}>
							Calculating route...
						</Alert>
					)}
					{showFasterOffer && fasterOffer && <Box sx={{ order: 2 }}><FasterRouteOffer savedSeconds={fasterOffer.savedSeconds} arrival={new Date(Date.now() + routeSeconds(fasterOffer.route) * 1000).toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" })} onSwitch={handleSwitchFaster} onKeep={handleKeepRoute} disabled={isRerouting} /></Box>}
					{/* The search sheet drops down over everything below the buttons, so while it is open a closure goes above them. */}
					{showAlertBanner && <Box sx={{ order: searching ? 0 : 2 }}><RouteAlerts alerts={routeAlerts.slice(0, 1)} onDismiss={id => setDismissedAlerts(ids => new Set(ids).add(id))} /></Box>}
					{sentPlace && <Box sx={{ order: 2 }}><SentPlaceCard name={sentPlace.name} onAdd={() => addSentPlace(sentPlace)} onLater={() => phonePlace.later(sentPlace)} onDismiss={() => phonePlace.settle(sentPlace.id)} disabled={routeBusy} /></Box>}
					{loadProblems.map((text) => <Box key={text} sx={{ order: 2 }}><QuietNotice action={<DriveButton color="inherit" aria-label="Dismiss" onClick={() => setSeenProblems((seen) => [...seen, text])} sx={{ minWidth: 76, minHeight: 76, p: 0 }}><CloseRounded /></DriveButton>}><Box component="span" sx={{ fontSize: 24 }}>{text}</Box></QuietNotice></Box>)}
					{navActive && !guidance.muted && guidance.silent && <Box sx={{ order: 2 }}><QuietNotice><Box component="span" sx={{ fontSize: 26 }}>No spoken directions: {guidance.silent}</Box></QuietNotice></Box>}
					{navActive && rerouteFailed && <Box sx={{ order: 2 }}><QuietNotice><Box component="span" sx={{ fontSize: 26 }}>No new route yet. It will update when there is signal.</Box></QuietNotice></Box>}
					{routeError && <Box sx={{ order: 2 }}>
						<QuietNotice action={<DriveButton color="inherit" aria-label="Dismiss" onClick={() => setRouteError(null)} sx={{ minWidth: 76, minHeight: 76, p: 0 }}><CloseRounded /></DriveButton>}>
							<Box component="span" role="alert" sx={{ fontSize: 26 }}>{routeError}</Box>
						</QuietNotice>
					</Box>}
				<Box
					sx={{
						position: "relative",
						zIndex: 12,
						order: navActive ? 0 : 1,
					}}
				>
					{pendingDest ? (
						<ConfirmNavDialog
							position={pendingDest.buildingCoords}
							placeName={pendingDest.placeName}
							details={pendingDest.details}
							isDriving={isDriving}
							choices={pendingDest.routes.map(r => summarizeManeuvers(r.maneuvers))}
							selected={pendingDest.routes.indexOf(pendingDest.route)}
							onChoose={(index) => {
								const route = pendingDest.routes[index];
								if (!route || isDriving) return;
								chooseRouteRef.current(route.coords);
							}}
							detour={pendingDest.left && detourLabel(pendingDest.route.maneuvers, pendingDest.left)}
							etaSeconds={secondsToPlace(pendingDest.route, pendingDest.action, pendingDest.stops.length)}
							duration={pendingDest.duration}
							distance={pendingDest.distance}
							confirmLabel={
								pendingDest.action === "stop" ? "Add stop" : "Go"
							}
							onConfirm={handleConfirmNav}
							onCancel={handleCancelSearch}
							disabled={changingStops}
							autoConfirmSeconds={pendingDest.autoStart ? 10 : undefined}
						/>
					) : navActive && stopDraft ? (
						<StopsEditor places={stopDraft} changed={stopsChanged} busy={routeBusy || changingStops} onChange={setStopDraft} onCancel={closeStops} onApply={() => void changeStops(stopDraft)} />
					) : navActive ? (
						<Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 1 }}>
						{reached ? <ReachedStopCard name={reached.stop.name} next={navStops[0]?.name ?? navDestNameRef.current ?? "your destination"} onDone={() => setReached(null)} />
							: toNextStop && <NextStopCard name={navStops[0].name} km={toNextStop.km} seconds={toNextStop.seconds} total={navStops.length} onOpen={openStops} onSkip={passedStop === navStops[0] ? skipStop : undefined} busy={routeBusy || changingStops} />}
						<TripInfoCard
							maneuvers={maneuvers}
							currentStep={currentStep}
							distanceToNextM={distanceToNextM}
							timeToNextS={timeToNextS}
							toolsOpen={navToolsOpen}
                            onToggleTools={() => {
								// The search drops down from the options, so it goes away with them, and the keyboard with it.
								if (navToolsOpen) setOpenPanel(panel => panel === "media" ? panel : null);
								setNavToolsOpen(!navToolsOpen);
							}}
                            onLocate={handleLocate}
                            onEndNav={() => handleEndNavigation(false)}
							isDriving={isDriving}
							muted={guidance.muted}
							onToggleMute={guidance.toggleMute}
							voiceSupported={guidance.supported}
							orientation={orientation}
							canLocate={cameraMode !== "following"}
							onToggleOrientation={handleViewButton}
						/>
						</Box>
					) : arrivedAt ? (
						<Box role="status" sx={{ bgcolor: "background.paper", borderRadius: 3, border: "1px solid", borderColor: "divider", p: 2, display: "flex", alignItems: "center", gap: 2 }}>
							<FlagRounded color="primary" sx={{ fontSize: 56, flexShrink: 0 }} />
							<Box sx={{ flex: 1, minWidth: 0 }}>
								<Typography sx={{ fontSize: 34, fontWeight: 800 }}>You have arrived</Typography>
								<Typography noWrap sx={{ fontSize: 26, color: "text.secondary" }}>{arrivedAt.split(",")[0]}</Typography>
							</Box>
							<DriveButton variant="contained" onClick={() => setArrivedAt(null)}>Done</DriveButton>
						</Box>
					) : waitingTrip ? (
						<Box role="status" sx={{ bgcolor: "background.paper", borderRadius: 3, border: "1px solid", borderColor: "divider", p: 2, display: "flex", alignItems: "center", gap: 2 }}>
							<FlagRounded color="primary" sx={{ fontSize: 56, flexShrink: 0 }} />
							<Box sx={{ flex: 1, minWidth: 0 }}>
								<Typography noWrap sx={{ fontSize: 34, fontWeight: 800 }}>Carry on to {shortName(waitingTrip.trip.name)}</Typography>
								<Typography noWrap sx={{ fontSize: 26, color: "text.secondary" }}>Waiting for signal</Typography>
							</Box>
							<DriveButton color="inherit" variant="outlined" onClick={cancelWaitingTrip}>Cancel</DriveButton>
						</Box>
					) : null}
				</Box>
				</Box>
			<Box
				sx={{ position: "absolute", inset: 0 }}
			>
				<Box
					ref={mapContainer}
					sx={{
						position: "absolute",
						inset: 0,
						overflow: "hidden",
					}}
				/>

			</Box>
			<RoadSongs songs={roadSongs} onClose={closeRoadSongs} />
			<CarControls key={accountEpoch} navigating={navActive} clear={clearView} overlay={showSpeed ? speedOverlay : undefined} isDriving={isDriving} panel={openPanel === "media" ? "media" : null} setPanel={setOpenPanel} editing={dockEditing} onEditingChange={setDockEditing} side={dockSide} noMusic={inService} messageCard={messageCard} />
			{/* Clear view hides everything else, so the way back is always here: a quiet button in the corner. */}
			{clearView && <DriveButton color="inherit" aria-label="Show the controls" onClick={() => setClearView(false)} sx={{ position: "absolute", left: 24, bottom: 24, zIndex: 30, minWidth: 0, width: 72, height: 72, borderRadius: "50%", opacity: 0.6, bgcolor: (theme: Theme) => alpha(theme.palette.background.paper, 0.85), border: "1px solid", borderColor: "divider", boxShadow: 6, "&:hover, &:focus-visible": { opacity: 1, bgcolor: (theme: Theme) => alpha(theme.palette.background.paper, 0.95) } }}><VisibilityRounded sx={{ fontSize: 36 }} /></DriveButton>}
		</Box>
	);
}
