import { useCallback, useEffect, useRef, useState } from "react";
import { remoteBridge } from "./useRemoteDestination";
import { useEvery } from "./usePhoneSync";
import { addFix, readLog, SERVICE_LOG_KEY, type ServiceLog } from "../lib/serviceMode";
import { dueList, dueTiles, odometerNow, readBook, type Book, type DueTile } from "../lib/logbook";

/** How often the log is written to disk while driving: little is lost when the power goes. */
const SAVE_MS = 5000;

/**
 * While service mode is on, counts the distance and top speed from real GPS fixes, checkpointed to local storage.
 * `record` is cheap to call on every fix; it does nothing outside service mode.
 */
export function useServiceLog(inService: boolean) {
	const log = useRef<ServiceLog | null>(null);
	const savedAt = useRef(0);
	const [distanceM, setDistanceM] = useState(0);
	useEffect(() => {
		if (!inService) { log.current = null; return; }
		log.current = readLog(localStorage.getItem(SERVICE_LOG_KEY));
		setDistanceM(log.current.distanceM);
		return () => { if (log.current) try { localStorage.setItem(SERVICE_LOG_KEY, JSON.stringify(log.current)); } catch { /* Kept in memory only. */ } };
	}, [inService]);
	const record = useCallback((pos: [number, number], speedMs: number, t: number) => {
		if (!log.current) return;
		log.current = addFix(log.current, pos, speedMs, t);
		const now = Date.now();
		if (now - savedAt.current < SAVE_MS) return;
		savedAt.current = now;
		try { localStorage.setItem(SERVICE_LOG_KEY, JSON.stringify(log.current)); } catch { /* Tried again on the next fix. */ }
		setDistanceM(log.current.distanceM);
	}, []);
	return { record, distanceM };
}

export interface ServiceDue { title: string; detail: string; soon: boolean }
export interface ServiceReminders { paired: boolean; loaded: boolean; due: ServiceDue[]; tiles: DueTile[]; odometerKm: number | null }

const LOGBOOK_MS = 10 * 60 * 1000;

/**
 * The WOF, rego and service reminders from the phone's logbook, with the odometer worked out from the car's own trips.
 * Read now and then from the relay; the car never changes the logbook.
 */
export function useServiceReminders(carDistanceM: number | null): ServiceReminders {
	const [book, setBook] = useState<Book | null>(null);
	const [paired, setPaired] = useState(false);
	const [loaded, setLoaded] = useState(false);
	useEvery(LOGBOOK_MS, async () => {
		const bridge = remoteBridge();
		const code = bridge && (await bridge.getState()).code;
		setPaired(!!code);
		if (!bridge || !code) return;
		const reply = await bridge.request("GET", "logbook");
		if (!reply.ok) return;
		setBook(readBook((reply.data as { value?: unknown } | undefined)?.value));
		setLoaded(true);
	}, 8000);
	if (!book) return { paired, loaded, due: [], tiles: [], odometerKm: null };
	const odometerKm = odometerNow(book, carDistanceM);
	return { paired, loaded, due: dueList(book, odometerKm, new Date()), tiles: dueTiles(book, odometerKm, new Date()), odometerKm };
}
