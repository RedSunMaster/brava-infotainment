import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { ipcRenderer } from "electron";
import { createProfile, deleteProfile, enterService, exitService, restoreService, type ServiceBackup, SERVICE_PROFILE, switchProfile, updateProfile, type Profile, type ProfileState } from "../lib/profiles";
import { readVisit, SERVICE_LAST_KEY, type ServiceVisit } from "../lib/serviceMode";

interface ProfileContextValue {
	profiles: Profile[];
	active: Profile;
	switchTo: (id: string) => void;
	create: (name: string, avatar: string, color: string) => void;
	update: (id: string, patch: Partial<Pick<Profile, "name" | "avatar" | "color">>) => void;
	remove: (id: string) => void;
	/** Service mode is on: the active profile is the empty Service one. */
	inService: boolean;
	/** When service mode started, while it is on. */
	serviceStartedAt: number | null;
	startService: (pin: string) => boolean;
	/** False for a wrong PIN. */
	endService: (pin: string) => boolean;
	/** The last finished service visit, if any. */
	lastVisit: ServiceVisit | null;
	/** The visit that just ended, until it has been seen. */
	justEnded: ServiceVisit | null;
	dismissJustEnded: () => void;
}

const ProfileContext = createContext<ProfileContextValue | null>(null);

const store = (): Storage | null => { try { return window.localStorage; } catch { return null; } };
function checkpoint(action: "read" | "save" | "clear", backup?: ServiceBackup) {
	const result = ipcRenderer.sendSync("service:checkpoint", action, backup);
	if (result === false) throw new Error("Could not access the service session");
	return result;
}
// Without storage there is one throwaway profile; nothing can be switched or saved.
const FALLBACK: ProfileState = { activeId: "driver", profiles: [{ id: "driver", name: "Driver", avatar: "🙂", color: "#2563eb" }] };

/**
 * Holds the driver profiles. Everything inside is remounted when the active profile changes, so every screen
 * and hook re-reads its settings from the newly loaded profile instead of needing to know about profiles.
 */
export function ProfileProvider({ children }: { children: React.ReactNode }) {
	const [initial] = useState<ProfileState | null>(() => {
		try {
			const backup = checkpoint("read");
			const s = store();
			if (!s) return backup ? null : FALLBACK;
			return restoreService(s, backup);
		} catch (error) {
			console.error("Could not restore service mode", error);
			return null;
		}
	});
	if (!initial) return <main style={{ background: "#111", color: "white", padding: 48, fontSize: 26 }}>
		<p>Could not check service mode. Driver profiles are locked until storage is available.</p>
		<button style={{ fontSize: 26, padding: 24 }} onClick={() => window.location.reload()}>Try again</button>
	</main>;
	return <LoadedProfiles initial={initial}>{children}</LoadedProfiles>;
}

function LoadedProfiles({ children, initial }: { children: React.ReactNode; initial: ProfileState }) {
	const [state, setState] = useState(initial);
	const run = useCallback((change: (storage: Storage) => ProfileState) => { const s = store(); if (s) setState(change(s)); }, []);
	const [lastVisit, setLastVisit] = useState<ServiceVisit | null>(() => readVisit(store()?.getItem(SERVICE_LAST_KEY) ?? null));
	const [justEnded, setJustEnded] = useState<ServiceVisit | null>(null);
	const value = useMemo<ProfileContextValue>(() => ({
		profiles: state.profiles,
		active: state.service ? SERVICE_PROFILE : state.profiles.find(item => item.id === state.activeId) ?? state.profiles[0],
		inService: !!state.service,
		serviceStartedAt: state.service?.startedAt ?? null,
		startService: pin => {
			const s = store();
			if (!s) return false;
			try {
				const next = enterService(s, pin, Date.now(), backup => checkpoint("save", backup));
				setState(next);
				return !!next.service;
			} catch { return false; }
		},
		endService: pin => {
			const s = store();
			const result = s && exitService(s, pin, Date.now(), () => checkpoint("clear"));
			if (!result) return false;
			setLastVisit(result.visit);
			setJustEnded(result.visit);
			setState(result.state);
			return true;
		},
		lastVisit,
		justEnded,
		dismissJustEnded: () => setJustEnded(null),
		switchTo: id => run(s => switchProfile(s, id)),
		create: (name, avatar, color) => run(s => createProfile(s, name, avatar, color)),
		update: (id, patch) => run(s => updateProfile(s, id, patch)),
		// The profile's explored map (kept in a file, not local storage) goes with it.
		remove: id => { run(s => deleteProfile(s, id)); void ipcRenderer.invoke("exploration:delete", id).catch((): void => undefined); void ipcRenderer.invoke("pacman:delete", id).catch((): void => undefined); void ipcRenderer.invoke("drives:delete", id).catch((): void => undefined); },
	}), [state, run, lastVisit, justEnded]);
	return <ProfileContext.Provider value={value}><React.Fragment key={state.activeId}>{children}</React.Fragment></ProfileContext.Provider>;
}

export function useProfiles(): ProfileContextValue {
	const value = useContext(ProfileContext);
	if (!value) throw new Error("useProfiles needs a ProfileProvider");
	return value;
}
