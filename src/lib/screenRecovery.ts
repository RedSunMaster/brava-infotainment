/** What to do when the screen (the page the app is drawn in) stops working. Pure logic: screenRecoveryMain.ts acts on it. */

const CRASH_WINDOW_MS = 60_000;
const CRASHES = 3;
/** The app is not restarted again for crashes this soon after the last time: it did not help. */
const RESTART_AGAIN_MS = 10 * 60_000;

/**
 * After a crash (the last of `crashes`): load the screen again; after three in a minute, restart the whole app; and if it was
 * already restarted for that a little while ago, stop, and leave trying again to the driver.
 */
export function afterCrash(crashes: readonly number[], restartedAt: number | null): "reload" | "restart" | "stop" {
	const now = crashes[crashes.length - 1];
	if (crashes.filter(time => now - time < CRASH_WINDOW_MS).length < CRASHES) return "reload";
	return restartedAt !== null && Math.abs(now - restartedAt) < RESTART_AGAIN_MS ? "stop" : "restart";
}

/** How long the message is up before the screen reloads by itself after a fault, and how often it does so before waiting to be told. */
export const RELOAD_AFTER_MS = 5000;
const RELOAD_WINDOW_MS = 5 * 60_000;
const RELOADS = 3;
/** The recent times the screen reloaded itself, read from `raw`; null once that is enough. */
export function recentReloads(raw: string | null, now: number): number[] | null {
	let times: unknown;
	try { times = JSON.parse(raw ?? "[]"); } catch { times = []; }
	const recent = (Array.isArray(times) ? times : []).filter((time): time is number => typeof time === "number" && Math.abs(now - time) < RELOAD_WINDOW_MS);
	return recent.length < RELOADS ? recent : null;
}
