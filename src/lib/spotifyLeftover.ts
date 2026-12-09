// When the car loses power mid-song, Spotify's servers can go on saying that song is playing on the app's player, which no longer
// exists. The app remembers the ids its in-app player has had, so it can tell such a report from music that is really playing.

const KEY = "brava-spotify-player-ids";

export function pastPlayerIds(): string[] {
	try { const value = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(value) ? value.filter(id => typeof id === "string") : []; } catch { return []; }
}

export function rememberPlayerId(id: string): void {
	try { localStorage.setItem(KEY, JSON.stringify([...pastPlayerIds().filter(old => old !== id), id].slice(-20))); } catch { /* Only the check after a restart is lost. */ }
}

/**
 * True when Spotify's report is about this app's own player, now or in an earlier run. Only ask when the in-app player says it has
 * nothing loaded: then no sound can be coming from it, whatever the report says.
 */
export function isLeftover(deviceId: string | null | undefined, own: string | null, past: string[]): boolean {
	return !!deviceId && (deviceId === own || past.includes(deviceId));
}
