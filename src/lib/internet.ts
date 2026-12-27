/**
 * Whether there is internet: one answer for the whole app. A phone's hotspot stays connected where the phone itself has no signal,
 * so being on a network is not enough. When something suggests the signal has gone, a small request is tried, and only no answer for
 * a while counts as offline: a short tunnel does not. Any answer from the internet to anything the app asks counts just as well, so
 * while there are some nothing extra is sent.
 */

/** No answer to anything for this long is offline. */
const GONE_AFTER_MS = 30_000;
/** While it is not certain, it is tried this often. */
const UNSURE_EVERY_MS = 10_000;
/** While Spotify plays (its player goes quiet without saying why), it is tried after this long with no answer to anything else. */
const WATCH_EVERY_MS = 30_000;
/** While offline. */
const OFFLINE_EVERY_MS = 20_000;
/** Answers this far apart are back online: one alone can be a patchy signal. */
const BACK_AFTER_MS = 5_000;
/** Just joined a network: one answer is enough, and it is tried this many times quickly before settling into the pace above. */
const JOINED_TRIES = 3;

const onNetwork = (): boolean => typeof navigator === "undefined" || navigator.onLine !== false;

/** Whether a server answers at all (any answer counts). Says nothing but that this computer asked: no key, no cookies, no page address. */
export async function answers(url: string, timeoutMs = 5000): Promise<boolean> {
	try {
		await fetch(url, { method: "HEAD", mode: "no-cors", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(timeoutMs) });
		return true;
	} catch { return false; }
}

/** Two services the app uses anyway; the second only if the first does not answer, so one of them being down is not "offline". */
const probeInternet = async (): Promise<boolean> => await answers("https://api.mapbox.com/") || await answers("https://api.spotify.com/");

export function createInternet(probe: () => Promise<boolean> = probeInternet) {
	const now = () => performance.now();
	const listeners = new Set<() => void>();
	let online = onNetwork();
	let answeredAt = -Infinity;
	/** When the first of the requests that got no answer was sent, since the last that did. */
	let silentSince: number | null = null;
	/** The first answer after being offline. */
	let backSince: number | null = null;
	let joined = 0;
	let watchers = 0;
	let probing = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const set = (next: boolean) => {
		if (next === online) return;
		online = next;
		silentSince = backSince = null;
		for (const listener of [...listeners]) listener();
	};
	const plan = (wait = online ? silentSince !== null ? UNSURE_EVERY_MS : watchers ? WATCH_EVERY_MS : null : backSince !== null || joined > 0 ? BACK_AFTER_MS : OFFLINE_EVERY_MS) => {
		if (probing) return;
		clearTimeout(timer);
		timer = wait === null || !onNetwork() ? undefined : setTimeout(() => void check(), wait);
	};
	const check = async () => {
		if (probing || !onNetwork()) return;
		const asked = now();
		timer = undefined;
		probing = true;
		const answered = await probe().catch(() => false);
		probing = false;
		if (answered) reached();
		// Unless something else was answered in the meantime.
		else if (onNetwork() && answeredAt <= asked) {
			backSince = null;
			if (joined > 0) joined--;
			if (online) {
				silentSince ??= asked;
				if (now() - silentSince >= GONE_AFTER_MS) set(false);
			}
		}
		if (timer === undefined) plan();
	};
	/** Something on the internet answered. */
	const reached = () => {
		if (!onNetwork()) return;
		answeredAt = now();
		silentSince = null;
		if (!online) {
			if (joined > 0 || (backSince !== null && answeredAt - backSince >= BACK_AFTER_MS)) { joined = 0; set(true); }
			// More answers at the same moment do not put off the check that settles it.
			else if (backSince !== null) return;
			else backSince = answeredAt;
		}
		plan();
	};
	if (typeof window !== "undefined") {
		window.addEventListener("offline", () => { joined = 0; backSince = null; set(false); plan(); });
		window.addEventListener("online", () => { if (online) return; joined = JOINED_TRIES; void check(); });
	}

	return {
		online: () => online,
		subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
		reached,
		/** A request failed, or is taking very long. Worth a look, unless something was answered just now or a look is already planned. */
		suspect: () => {
			if (!online || silentSince !== null) return;
			plan(Math.max(0, UNSURE_EVERY_MS - (now() - answeredAt)));
		},
		/** Keeps an eye on it until the returned function is called. */
		watch: () => {
			watchers++;
			if (timer === undefined) plan();
			// A check already planned still goes ahead: the player may have stopped because the signal went.
			return () => { watchers--; };
		},
	};
}

export const internet = createInternet();
