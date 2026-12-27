import { useCallback, useEffect, useRef, useState } from "react";
import { ipcRenderer } from "electron";
import mapboxgl from "mapbox-gl";
import type { LngLat } from "../lib/exploration";
import { FixClock, NO_TRIPS, TripRecorder, addDropped, readEarlier, readTrips, withOpenTrip, trimTrips, tripSeconds, BAND_LABEL, scoreBand, type DriveEvent, type DriveSave, type LiveDrive, type Trip, type TripTotals } from "../lib/drives";
import { computeStreaks, currentChallenges, doneIds } from "../lib/driveChallenges";
import { Race, clock } from "../lib/raceGhost";
import { countTrips } from "../lib/carDistance";
import { loadNotice } from "../lib/loadNotice";
import type { DrivesLoad } from "../drivesMain";
import type { DiscoveryNotice } from "./useExploration";

const NOTICE_MS = 7_000;
const FLASH_MS = 3_500;
/** The dashboard's numbers are refreshed this often, not on every fix. */
const PUBLISH_MS = 900;
const GHOST_STEP_MS = 200;
const RETRY_MS = 15_000;
/** The trip under way is saved this often, so switching the car off loses at most this much of it. */
const CHECKPOINT_MS = 20_000;

export interface RaceStatus {
	/** Seconds behind (+) or ahead (−) of the ghost. */
	deltaS: number;
	/** How far along the ghost's road the car is, 0 to 1. */
	progress: number;
	/** The ghost's total time, and the date of its run. */
	ghostSeconds: number;
	ghostDate: number;
}

export interface DriveFlash { kind: DriveEvent; key: number }

const EVENT_TEXT: Record<DriveEvent, string> = { brake: "Hard braking", accel: "Hard acceleration", corner: "Sharp cornering" };
export const flashText = (flash: DriveFlash) => EVENT_TEXT[flash.kind];

/**
 * Records every real drive as trips (from GPS fixes, never simulated ones), keeps them in a file per profile, scores how smoothly each
 * was driven, finds the earlier run of the same route to race as a ghost, and announces trip results, finished challenges and streaks.
 */
export function useDrives(
	mapRef: React.RefObject<mapboxgl.Map | null>,
	mapLoaded: boolean,
	profileId: string,
	showGhost: boolean,
	/** The posted limit under the car in metres per second, where it is known. */
	limitSource: React.RefObject<() => number | null>,
	/** The destination navigation is heading for, if any. */
	destinationSource: React.RefObject<() => LngLat | null>,
) {
	const [trips, setTrips] = useState<Trip[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [live, setLive] = useState<LiveDrive | null>(null);
	const [race, setRace] = useState<RaceStatus | null>(null);
	const [flash, setFlash] = useState<DriveFlash | null>(null);
	const [notices, setNotices] = useState<DiscoveryNotice[]>([]);
	/** Set when the saved file was damaged: one line saying what became of it. */
	const [loadProblem, setLoadProblem] = useState<string | null>(null);
	/** What the trips too old to keep added up to. */
	const [earlier, setEarlier] = useState(NO_TRIPS);

	const tripsRef = useRef<Trip[]>([]);
	const earlierRef = useRef<TripTotals>(NO_TRIPS);
	const loadedRef = useRef(false);
	/** Trips finished before the saved ones were read; added once they are. */
	const pending = useRef<Trip[]>([]);
	const dirty = useRef(false);
	const recorder = useRef(new TripRecorder());
	const clockRef = useRef(new FixClock());
	const lastCheckpoint = useRef(0);
	/** Whether a trip under way is saved, so there is something to clear once it is filed. */
	const openSaved = useRef(false);
	const raceRef = useRef<Race | null>(null);
	/** The trip that race belongs to (its start time), so a new trip starts a new search. */
	const raceFor = useRef<number | null>(null);
	const lastPublish = useRef(0);
	const raceStatus = useRef<RaceStatus | null>(null);
	const showGhostRef = useRef(showGhost);
	showGhostRef.current = showGhost;

	const notify = useCallback((item: Omit<DiscoveryNotice, "key">) => {
		const notice: DiscoveryNotice = { ...item, key: `${item.kind}:${item.name}:${Date.now()}:${Math.random()}` };
		setNotices(list => [...list, notice].slice(-3));
		window.setTimeout(() => setNotices(list => list.filter(entry => entry.key !== notice.key)), NOTICE_MS);
	}, []);
	const dismissNotice = useCallback((key: string) => setNotices(list => list.filter(item => item.key !== key)), []);

	const save = useCallback(() => {
		if (!loadedRef.current || !dirty.current) return;
		dirty.current = false;
		const data: DriveSave = { version: 1, trips: tripsRef.current, ...(earlierRef.current.trips ? { earlier: earlierRef.current } : {}) };
		void ipcRenderer.invoke("drives:save", profileId, JSON.stringify(data)).catch(() => { dirty.current = true; });
	}, [profileId]);

	/** Saves the trip under way (or clears the saved one once there is none), so it survives the car being switched off. */
	const checkpoint = useCallback(() => {
		if (!loadedRef.current) return;
		lastCheckpoint.current = Date.now();
		const trip = recorder.current.preview();
		if (!trip && !openSaved.current) return;
		openSaved.current = !!trip;
		void ipcRenderer.invoke("drives:open", profileId, trip ? JSON.stringify(trip) : null).catch((): void => undefined);
	}, [profileId]);

	const publish = useCallback(() => {
		lastPublish.current = Date.now();
		setLive(recorder.current.live);
		const status = raceStatus.current;
		setRace(status ? { ...status } : null);
	}, []);

	/** Takes on a list of trips, dropping the oldest once there are too many (what they added up to is kept). */
	const keepTrips = useCallback((all: Trip[], before: TripTotals): Trip[] => {
		tripsRef.current = trimTrips(all);
		earlierRef.current = addDropped(before, all);
		setTrips(tripsRef.current);
		setEarlier(earlierRef.current);
		return tripsRef.current;
	}, []);

	/** A trip has ended: file it, and say how it went. */
	const addTrip = useCallback((finished: Trip) => {
		const now = Date.now();
		const ghost = raceRef.current?.ghost;
		const trip: Trip = ghost && ghost.finished(finished.to) ? { ...finished, race: { ghostId: ghost.trip.id, deltaS: tripSeconds(finished) - tripSeconds(ghost.trip) } } : finished;
		raceRef.current = null; raceFor.current = null; raceStatus.current = null;
		if (!loadedRef.current) { pending.current.push(trip); publish(); return; }
		const before = tripsRef.current;
		const doneBefore = doneIds(currentChallenges(now, before));
		const streakBefore = computeStreaks(before, now);
		const after = keepTrips([...before, trip], earlierRef.current);
		countTrips(localStorage, profileId, before, [trip], after);
		dirty.current = true;
		save();
		checkpoint();

		const km = (trip.distanceM / 1000).toFixed(1);
		if (trip.score !== null) notify({ kind: "drive", name: `${trip.score} · ${BAND_LABEL[scoreBand(trip.score)]}`, detail: `Smooth driving · ${km} km trip` });
		if (trip.race) notify({ kind: "drive", name: trip.race.deltaS < 0 ? `${clock(trip.race.deltaS)} faster` : trip.race.deltaS > 0 ? `${clock(trip.race.deltaS)} slower` : "Dead level", detail: trip.race.deltaS < 0 ? "You beat your ghost" : "The ghost won this one" });
		const doneAfter = currentChallenges(now, after);
		for (const challenge of [...doneAfter.daily, ...doneAfter.weekly]) if (challenge.done && !doneBefore.has(challenge.id)) notify({ kind: "drive", name: challenge.title, detail: challenge.period === "day" ? "Daily challenge complete" : "Weekly challenge complete" });
		const streakAfter = computeStreaks(after, now);
		if (streakAfter.days > streakBefore.days && streakAfter.days > 1) notify({ kind: "drive", name: `${streakAfter.days} days in a row`, detail: "Driving streak" });
		if (streakAfter.smooth > streakBefore.smooth && streakAfter.smooth >= 3) notify({ kind: "drive", name: `${streakAfter.smooth} smooth trips in a row`, detail: "Smooth streak" });
		publish();
	}, [checkpoint, keepTrips, notify, profileId, publish, save]);

	/** Every real fix, with the time the receiver took it where it says. */
	const recordFix = useCallback((pos: LngLat, speed: number, bearing: number | null, fixTime: number | null = null) => {
		const now = clockRef.current.time(fixTime, Date.now());
		const limit = limitSource.current?.() ?? null;
		const result = recorder.current.fix(now, pos, speed, bearing, limit);
		if (result.finished) addTrip(result.finished);
		if (result.event) {
			setFlash({ kind: result.event, key: now });
			window.setTimeout(() => setFlash(current => current && current.key === now ? null : current), FLASH_MS);
		}
		const drive = recorder.current.live;
		if (drive) {
			// A new trip looks for its ghost from where it started.
			if (raceFor.current !== drive.startedAt) {
				raceFor.current = drive.startedAt;
				const origin = recorder.current.origin;
				raceRef.current = origin && loadedRef.current ? new Race(tripsRef.current, origin) : null;
			}
			const standing = raceRef.current?.fix(pos, drive.distanceM, (now - drive.startedAt) / 1000, destinationSource.current?.() ?? null);
			const ghost = raceRef.current?.ghost;
			raceStatus.current = standing && ghost ? { deltaS: standing.deltaS, progress: ghost.length > 0 ? Math.min(1, standing.along / ghost.length) : 0, ghostSeconds: tripSeconds(ghost.trip), ghostDate: ghost.trip.start } : null;
		}
		if (result.event || result.finished || Date.now() - lastPublish.current >= PUBLISH_MS) publish();
		// The history too, if saving it failed: until it is saved, the finished trip is only in memory.
		if (drive && Date.now() - lastCheckpoint.current >= CHECKPOINT_MS) { save(); checkpoint(); }
	}, [addTrip, checkpoint, destinationSource, limitSource, publish, save]);

	// This profile's trips. If the file exists but cannot be read, nothing is saved over it and loading is tried again.
	useEffect(() => {
		let cancelled = false;
		let retry: number | undefined;
		const recorderForProfile = new TripRecorder();
		recorder.current = recorderForProfile;
		openSaved.current = false;
		const load = () => {
			void (ipcRenderer.invoke("drives:load", profileId) as Promise<DrivesLoad>).catch((cause: unknown): DrivesLoad => ({ status: "error", message: String(cause) })).then(result => {
				if (cancelled) return;
				if (result.status === "error") {
					console.error("Trip history could not be read; not saving over it, trying again.", result);
					retry = window.setTimeout(load, RETRY_MS);
					return;
				}
				const saved = result.status === "ok" ? readTrips(result.data) : [];
				// A trip cut off by the car being switched off is filed from its last save (once: it may have ended since).
				const withOpen = withOpenTrip(saved, result.open);
				openSaved.current = result.open != null;
				const early = pending.current.splice(0).filter(trip => !withOpen.some(other => other.id === trip.id || other.start === trip.start));
				const all = [...withOpen, ...early];
				const kept = keepTrips(all, result.status === "ok" ? readEarlier(result.data) : NO_TRIPS);
				countTrips(localStorage, profileId, all, [], kept);
				loadedRef.current = true;
				dirty.current = all.length > saved.length;
				setLoaded(true);
				setLoadProblem(loadNotice("trip history", result));
				save();
				checkpoint();
			});
		};
		load();
		const closeTrip = () => { const finished = recorderForProfile.finish(); if (finished) addTrip(finished); save(); };
		window.addEventListener("beforeunload", closeTrip);
		return () => {
			cancelled = true;
			window.clearTimeout(retry);
			window.removeEventListener("beforeunload", closeTrip);
			closeTrip();
			loadedRef.current = false;
			tripsRef.current = [];
			earlierRef.current = NO_TRIPS;
			raceRef.current = null; raceFor.current = null; raceStatus.current = null;
		};
	}, [profileId]);

	// The ghost on the map: a translucent dot that drives the old run at the time it took.
	useEffect(() => {
		const map = mapRef.current;
		if (!map || !mapLoaded) return;
		const element = document.createElement("div");
		element.setAttribute("aria-label", "Ghost");
		element.style.cssText = "width:30px;height:30px;border-radius:50%;background:rgba(140,190,255,0.55);border:3px solid rgba(255,255,255,0.85);box-shadow:0 0 14px 4px rgba(120,170,255,0.7);pointer-events:none;display:none";
		const marker = new mapboxgl.Marker({ element, pitchAlignment: "map", rotationAlignment: "map" }).setLngLat([0, 0]).addTo(map);
		const timer = window.setInterval(() => {
			const ghost = raceRef.current?.ghost;
			const drive = recorder.current.live;
			if (!ghost || !drive || !showGhostRef.current) { element.style.display = "none"; return; }
			marker.setLngLat(ghost.positionAt((Date.now() - drive.startedAt) / 1000));
			element.style.display = "block";
		}, GHOST_STEP_MS);
		return () => { window.clearInterval(timer); marker.remove(); };
	}, [mapRef, mapLoaded]);

	/** Clears this profile's trip history (and with it, challenges progress, streaks and ghosts). */
	const reset = useCallback(() => {
		if (!loadedRef.current) return;
		keepTrips([], NO_TRIPS);
		dirty.current = true;
		save();
	}, [keepTrips, save]);

	/** The trip under way as it would be filed now, or null: lets the phone see a drive before it ends (it may end by the power going). */
	const openTrip = useCallback(() => recorder.current.preview(), []);

	return { recordFix, trips, earlier, loadProblem, openTrip, loaded, live, race, flash, notices, dismissNotice, reset };
}
