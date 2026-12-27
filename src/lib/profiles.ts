/**
 * Driver profiles. Every setting the app keeps under a "brava-" or "brava." key (climate, favourites, saved
 * places, voice, route and map choices, theme, and anything added later) belongs to the active profile. Switching
 * stores the active profile's values, clears them, and loads the next profile's, so each driver finds the car as
 * they left it. The Spotify account (its tokens are not "brava-" keys, and the refresh token lives in the main process),
 * the music player set-up, and the profile list itself are shared and never swapped.
 */
import { EMPTY_LOG, hashPin, newSalt, readLog, SERVICE_LAST_KEY, SERVICE_LOG_KEY, validPin, validSession, type ServiceSession, type ServiceVisit } from "./serviceMode";

export interface Profile { id: string; name: string; avatar: string; color: string }
/** While `service` is set, the active profile is the hidden Service profile and `service.returnTo` is the owner's. */
export interface ProfileState { activeId: string; profiles: Profile[]; service?: ServiceSession }

export type StorageLike = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

export const AVATARS = ["🙂", "😎", "👩", "👨", "🧑", "🧒", "👵", "👴", "🐶", "🦊", "🏎️", "🌟"] as const;
export const COLOURS = ["#2563eb", "#16a34a", "#dc2626", "#d97706", "#9333ea", "#0891b2", "#db2777", "#64748b"] as const;
export const MAX_PROFILES = 8;
export const MAX_NAME = 16;

const PROFILES_KEY = "brava-profiles";
const DATA_PREFIX = "brava-profile-data:";
/**
 * Settings that describe the car, the Spotify account or the country rather than the driver, so every profile sees the same ones.
 * The suburb outlines alone can be megabytes: a copy for each profile would fill the storage.
 */
export const SHARED_KEYS: readonly string[] = [PROFILES_KEY, "brava-spotify-volume", "brava-master-volume", "brava-master-muted", "brava-sound-wiring", "brava-inapp-player", "brava-resume-music", "brava-phone-seen", "brava-phone-music-network", "brava-suburb-outlines", "brava-suburb-misses", "brava-trip-names", "brava-car-distance"];
const isScoped = (key: string) => (key.startsWith("brava-") || key.startsWith("brava.")) && !SHARED_KEYS.includes(key) && !key.startsWith(DATA_PREFIX) && !key.startsWith("brava-service-");

/** The profile a mechanic gets in service mode. It is not in the list, and starts empty every time. */
export const SERVICE_ID = "service";
export const SERVICE_PROFILE: Profile = { id: SERVICE_ID, name: "Service", avatar: "🔧", color: "#64748b" };

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const cleanName = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

function validProfile(item: unknown): item is Profile {
	const p = item as Profile | null;
	return !!p && typeof p.id === "string" && p.id.length > 0 && typeof p.name === "string" && cleanName(p.name).length > 0 && typeof p.avatar === "string" && typeof p.color === "string";
}

function write(storage: StorageLike, state: ProfileState): ProfileState {
	try { storage.setItem(PROFILES_KEY, JSON.stringify(state)); } catch { /* Kept for this session only. */ }
	return state;
}

/** The saved profiles, or null if there are none or they cannot be read. */
function savedProfiles(storage: StorageLike): ProfileState | null {
	try {
		const data = JSON.parse(storage.getItem(PROFILES_KEY) ?? "null") as Partial<ProfileState> | null;
		const profiles = Array.isArray(data?.profiles) ? data.profiles.filter(validProfile).slice(0, MAX_PROFILES) : [];
		if (profiles.length && data?.activeId === SERVICE_ID && validSession(data.service)) return { profiles, activeId: SERVICE_ID, service: data.service };
		if (profiles.length) return { profiles, activeId: profiles.some(item => item.id === data?.activeId) ? data!.activeId! : profiles[0].id };
	} catch { /* Damaged. */ }
	return null;
}

const plainProfile = (id: string, index: number): Profile => ({ id, name: index ? `Driver ${index + 1}` : "Driver", avatar: AVATARS[index % AVATARS.length], color: COLOURS[index % COLOURS.length] });

/** The saved profiles. First run makes one "Driver" profile that simply adopts the settings already on this device. */
export function readProfiles(storage: StorageLike): ProfileState {
	const saved = savedProfiles(storage);
	if (saved) return saved;
	const first = plainProfile(newId(), 0);
	return write(storage, { profiles: [first], activeId: first.id });
}

function scopedKeys(storage: StorageLike): string[] {
	const keys: string[] = [];
	for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key && isScoped(key)) keys.push(key); }
	return keys;
}

function stash(storage: StorageLike, id: string): boolean {
	const snapshot: Record<string, string> = {};
	for (const key of scopedKeys(storage)) { const value = storage.getItem(key); if (value !== null) snapshot[key] = value; }
	try { storage.setItem(DATA_PREFIX + id, JSON.stringify(snapshot)); } catch { return false; }
	return true;
}

function load(storage: StorageLike, id: string): void {
	for (const key of scopedKeys(storage)) storage.removeItem(key);
	try {
		const saved = storage.getItem(DATA_PREFIX + id);
		const snapshot = JSON.parse(saved ?? "{}") as Record<string, unknown>;
		// The snapshot goes first: it is at least as big as the settings in it, so they always fit in its place, and the active
		// profile's settings are not held twice.
		if (saved !== null) storage.removeItem(DATA_PREFIX + id);
		for (const [key, value] of Object.entries(snapshot)) if (isScoped(key) && typeof value === "string") storage.setItem(key, value);
	} catch { /* A damaged snapshot loads as defaults. */ }
}

/**
 * Makes `toId` the active profile, keeping the current one's settings for next time. If there is no room to keep them, nothing
 * changes: the profile that comes back is still the current one.
 */
export function switchProfile(storage: StorageLike, toId: string): ProfileState {
	const state = readProfiles(storage);
	if (state.service || toId === state.activeId || !state.profiles.some(item => item.id === toId)) return state;
	if (!stash(storage, state.activeId)) return state;
	load(storage, toId);
	return write(storage, { ...state, activeId: toId });
}

export function createProfile(storage: StorageLike, name: string, avatar: string, color: string): ProfileState {
	const state = readProfiles(storage);
	const clean = cleanName(name);
	if (!clean || state.profiles.length >= MAX_PROFILES) return state;
	return write(storage, { ...state, profiles: [...state.profiles, { id: newId(), name: clean, avatar, color }] });
}

export function updateProfile(storage: StorageLike, id: string, patch: Partial<Pick<Profile, "name" | "avatar" | "color">>): ProfileState {
	const state = readProfiles(storage);
	const name = patch.name === undefined ? undefined : cleanName(patch.name);
	if (name === "") return state;
	return write(storage, { ...state, profiles: state.profiles.map(item => item.id === id ? { ...item, ...patch, ...(name ? { name } : {}) } : item) });
}

/** Removes a profile and its saved settings. The active profile and the last one cannot be removed. */
export function deleteProfile(storage: StorageLike, id: string): ProfileState {
	const state = readProfiles(storage);
	if (id === state.activeId || id === state.service?.returnTo || state.profiles.length < 2 || !state.profiles.some(item => item.id === id)) return state;
	try { storage.removeItem(DATA_PREFIX + id); } catch { /* The profile is gone from the list either way. */ }
	return write(storage, { ...state, profiles: state.profiles.filter(item => item.id !== id) });
}

/** The settings a driver would miss most, copied to a file of their own with the profile list (see profilesBackupMain.ts). */
const BACKED_UP: readonly string[] = ["brava-saved-places", "brava-favourites"];
export interface ProfilesBackup { state: ProfileState; data: Record<string, Record<string, string>> }

const pickBackedUp = (read: (key: string) => unknown): Record<string, string> => Object.fromEntries(BACKED_UP.map(key => [key, read(key)]).filter((entry): entry is [string, string] => typeof entry[1] === "string"));

/**
 * Makes the backup's text, as often as it is asked: the other profiles' settings only change with `state`, so they are read once.
 * That text is null once another profile has taken over the settings in use, and always in service mode, when they are the
 * mechanic's (the owner's have a file of their own then).
 */
export function profilesBackup(storage: StorageLike, state: ProfileState): () => string | null {
	if (state.service) return () => null;
	const others: ProfilesBackup["data"] = {};
	for (const { id } of state.profiles) {
		if (id === state.activeId) continue;
		try {
			const snapshot = JSON.parse(storage.getItem(DATA_PREFIX + id) ?? "{}") as Record<string, unknown>;
			others[id] = pickBackedUp(key => snapshot[key]);
		} catch { /* Nothing worth keeping. */ }
	}
	return () => {
		if (savedProfiles(storage)?.activeId !== state.activeId) return null;
		return JSON.stringify({ state, data: { ...others, [state.activeId]: pickBackedUp(key => storage.getItem(key)) } } satisfies ProfilesBackup);
	};
}

/**
 * If the profile list is gone (a power cut can damage Chromium's storage), brings it back from the backup, or failing that from the
 * ids that have trips saved: a new id would leave every trip and explored map behind. Settings that did survive are left alone.
 */
export function restoreLostProfiles(storage: StorageLike, find: () => { backup: unknown; driveIds: readonly string[] }): void {
	if (savedProfiles(storage)) return;
	const { backup, driveIds } = find();
	const saved = backup as Partial<ProfilesBackup> | null;
	const listed = Array.isArray(saved?.state?.profiles) ? saved.state.profiles.filter(validProfile).slice(0, MAX_PROFILES) : [];
	if (!listed.length) {
		const profiles = driveIds.filter(id => id !== SERVICE_ID).slice(0, MAX_PROFILES).map(plainProfile);
		if (profiles.length) write(storage, { profiles, activeId: profiles[0].id });
		return;
	}
	const activeId = listed.some(item => item.id === saved!.state!.activeId) ? saved!.state!.activeId : listed[0].id;
	for (const { id } of listed) {
		const settings = pickBackedUp(key => saved!.data?.[id]?.[key]);
		try {
			if (id !== activeId) { if (storage.getItem(DATA_PREFIX + id) === null) storage.setItem(DATA_PREFIX + id, JSON.stringify(settings)); }
			else for (const [key, value] of Object.entries(settings)) if (storage.getItem(key) === null) storage.setItem(key, value);
		} catch { /* The list matters more than any one of these. */ }
	}
	write(storage, { profiles: listed, activeId });
}

// Written last so an interrupted handover cannot expose any remaining owner settings.
const SERVICE_READY = "brava-service-ready";
export interface ServiceBackup { state: ProfileState; owner: string }

export function restoreService(storage: StorageLike, backup: ServiceBackup | null): ProfileState {
	if (!backup) return readProfiles(storage);
	const { state, owner } = backup;
	if (state.activeId !== SERVICE_ID || !validSession(state.service) || !state.profiles.some(p => p.id === state.service.returnTo)) throw new Error("Invalid service backup");
	if (storage.getItem(SERVICE_READY) !== state.service.salt) {
		for (const key of scopedKeys(storage)) storage.removeItem(key);
		storage.removeItem(SERVICE_LOG_KEY);
	}
	storage.setItem(DATA_PREFIX + state.service.returnTo, owner);
	storage.setItem(PROFILES_KEY, JSON.stringify(state));
	storage.setItem(SERVICE_READY, state.service.salt);
	return state;
}

/**
 * Hands the car over: keeps the current driver's settings, then switches to an empty Service profile that only `pin` leaves.
 * Does nothing if service mode is already on or the PIN is not four digits.
 */
export function enterService(storage: StorageLike, pin: string, now: number, save?: (backup: ServiceBackup) => void): ProfileState {
	const state = readProfiles(storage);
	if (state.service || !validPin(pin)) return state;
	if (!stash(storage, state.activeId)) throw new Error("Could not save driver settings");
	const salt = newSalt();
	const next = { profiles: state.profiles, activeId: SERVICE_ID, service: { pin: hashPin(pin, salt), salt, startedAt: now, returnTo: state.activeId } };
	storage.setItem(PROFILES_KEY, JSON.stringify(next));
	try { save?.({ state: next, owner: storage.getItem(DATA_PREFIX + state.activeId)! }); }
	catch (error) {
		storage.setItem(PROFILES_KEY, JSON.stringify(state));
		throw error;
	}
	// The mechanic always starts from defaults, never from the last visit's settings.
	try { storage.removeItem(DATA_PREFIX + SERVICE_ID); } catch { /* Nothing to clear. */ }
	load(storage, SERVICE_ID);
	try { storage.setItem(SERVICE_LOG_KEY, JSON.stringify(EMPTY_LOG)); storage.setItem(SERVICE_READY, salt); } catch { /* The log starts on the first fix. */ }
	return next;
}

/**
 * Leaves service mode if `pin` is right: the owner's settings come back, the Service profile's are thrown away, and the
 * visit is returned (and kept as the last one). Null for a wrong PIN, or when service mode is not on.
 */
export function exitService(storage: StorageLike, pin: string, now: number, clear?: () => void): { state: ProfileState; visit: ServiceVisit } | null {
	const state = readProfiles(storage);
	if (!state.service || hashPin(pin, state.service.salt) !== state.service.pin) return null;
	const log = readLog(storage.getItem(SERVICE_LOG_KEY));
	const visit: ServiceVisit = { startedAt: state.service.startedAt, endedAt: now, distanceM: Math.round(log.distanceM), maxSpeedMs: log.maxSpeedMs };
	const back = state.profiles.some(item => item.id === state.service!.returnTo) ? state.service.returnTo : state.profiles[0].id;
	const next = { profiles: state.profiles, activeId: back };
	storage.setItem(PROFILES_KEY, JSON.stringify(next));
	try { clear?.(); } catch (error) {
		storage.setItem(PROFILES_KEY, JSON.stringify(state));
		throw error;
	}
	load(storage, back);
	try { storage.removeItem(DATA_PREFIX + SERVICE_ID); storage.removeItem(SERVICE_READY); storage.removeItem(SERVICE_LOG_KEY); storage.setItem(SERVICE_LAST_KEY, JSON.stringify(visit)); } catch { /* The visit is still returned. */ }
	return { state: next, visit };
}
