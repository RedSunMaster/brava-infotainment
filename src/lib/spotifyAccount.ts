/**
 * The Spotify accounts signed in on the car. Any of them can be picked at any time, whoever is driving; each profile
 * remembers the one it last picked. Each has its own saved refresh token. "" is the car's own account, signed in on the
 * car itself; the others are signed in from a phone, by QR code.
 */
export const SCOPES = [
	"user-read-playback-state",
	"user-modify-playback-state",
	"user-read-currently-playing",
	"playlist-read-private",
	"playlist-read-collaborative",
	"user-library-read", // liked songs, saved podcasts and audiobooks
	"user-library-modify", // liking and unliking the song that is playing
	"user-read-playback-position", // where each episode was left
	"streaming", // the in-app player (Web Playback SDK)
	"user-read-email",
	"user-read-private",
].join(" ");

export const TOKEN_KEY = "spotify_access_token";
export const EXPIRY_KEY = "spotify_token_expiry";
export const SCOPE_KEY = "spotify_scope"; // what the current sign-in was actually allowed to do
export interface Account { id: string; name: string; spotifyId?: string }

/** Sent when another account is picked; the music player starts again on it. */
export const ACCOUNT_EVENT = "brava-spotify-account-changed";
// Not "brava-" keys: they describe the whole car, so switching profile must not swap them.
const LIST_KEY = "spotify_accounts";
const OWNER_KEY = "spotify_token_owner";
/** A "brava-" key, so it belongs to the profile. */
const CHOICE_KEY = "brava-spotify-account";

/** Every account, the car's own first. */
export function accounts(): Account[] {
	let list: Account[] = [];
	try {
		const value = JSON.parse(localStorage.getItem(LIST_KEY) ?? "[]");
		if (Array.isArray(value)) list = value.filter(item => typeof item?.id === "string" && typeof item.name === "string");
	} catch { /* Only the car's own. */ }
	const car = list.find(item => item.id === "") ?? { id: "", name: "" };
	return [{ ...car, name: car.name || "Car's account" }, ...list.filter(item => item.id !== "")];
}

function store(list: Account[]): void {
	localStorage.setItem(LIST_KEY, JSON.stringify(list));
}

/** Adds an account or updates the one with the same id. */
export function saveAccount(account: Account): void {
	const list = accounts();
	store(list.some(item => item.id === account.id) ? list.map(item => item.id === account.id ? { ...item, ...account } : item) : [...list, account]);
}

export function removeAccount(id: string): void {
	if (id) store(accounts().filter(item => item.id !== id));
}

export function activeAccount(): string {
	const chosen = localStorage.getItem(CHOICE_KEY) ?? "";
	return accounts().some(item => item.id === chosen) ? chosen : "";
}

export function clearAccessToken(): void {
	for (const key of [TOKEN_KEY, EXPIRY_KEY, SCOPE_KEY]) localStorage.removeItem(key);
}

/** Drops an access token left over from another account. */
export function claimAccessToken(): void {
	const account = activeAccount();
	if ((localStorage.getItem(OWNER_KEY) ?? "") === account) return;
	clearAccessToken();
	localStorage.setItem(OWNER_KEY, account);
}

export function selectAccount(id: string): void {
	localStorage.setItem(CHOICE_KEY, id);
	clearAccessToken();
	window.dispatchEvent(new Event(ACCOUNT_EVENT));
}

// ─── PKCE helpers ─────────────────────────────────────────────────────────────

export function generateVerifier(length = 128): string {
	const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
	return Array.from(crypto.getRandomValues(new Uint8Array(length))).map((b) => chars[b % chars.length]).join("");
}

export async function generateChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const randomHex = (bytes = 16) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
