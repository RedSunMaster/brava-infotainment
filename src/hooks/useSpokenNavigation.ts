import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { naturalVoice } from "../lib/naturalVoice";
import { readAloudStatus, whyNoDirections, whySilent } from "../lib/readAloud";
import { MUSIC_NETWORK_KEY } from "../lib/phoneSync";
import { afterOpeningScreen } from "../lib/openingScreen";
import { onNetwork } from "./usePhoneMusic";
import { masterVolume, voiceLevels } from "./useMasterVolume";
import { appScale } from "../lib/masterVolume";
import type { VoiceKind } from "../lib/voiceLevels";
import { audioDucking, DUCK_LEAD_S } from "../lib/audioDucking";
import { announcementParts, type GuidanceStep, type Stage } from "../lib/spokenGuidance";
import { toSpeech } from "../lib/spokenText";
import { bandFor, quietForNotice, shouldAnnounce, thresholds, type Band } from "../lib/announceTiming";

export type { GuidanceStep } from "../lib/spokenGuidance";

/** How long to wait for a phrase that was not prepared in time before using the system voice, or giving up if there is none. */
const WAIT_MS = 4500;
const WAIT_ALONE_MS = 8000;
/** Something the driver asked to hear is worth a longer wait, as long as the button says so. */
const WAIT_ASKED_MS = 30_000;
/** A long message keeps the music down for all of it. */
const ASKED_DUCK_MS = 180_000;
/** How many manoeuvres ahead are prepared in the background. More would keep the car's two cores busy for phrases a change of route throws away. */
const PREPARE_AHEAD = 3;
const HOME_CHECK_MS = 60_000;

export type VoiceEngine = "natural" | "system";

/** The computer's own voice, if it has one: Linux often has none, and then says nothing without reporting it. */
const systemVoice = () => "speechSynthesis" in window && window.speechSynthesis.getVoices().length > 0;

function systemSpeak(text: string, volume: number, onEnd?: () => void): boolean {
	if (!systemVoice()) return false;
	const utterance = new SpeechSynthesisUtterance(text);
	utterance.lang = "en-NZ";
	utterance.volume = volume;
	const release = audioDucking.begin();
	const end = () => { release(); onEnd?.(); };
	utterance.onend = end;
	utterance.onerror = end;
	window.speechSynthesis.speak(utterance);
	return true;
}

/** The list of system voices arrives some time after the page starts. */
function onVoices(listener: () => void): () => void {
	if (!("speechSynthesis" in window)) return () => undefined;
	window.speechSynthesis.addEventListener("voiceschanged", listener);
	return () => window.speechSynthesis.removeEventListener("voiceschanged", listener);
}

function stopSpeaking() {
	naturalVoice.stop();
	if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

function readEngine(): VoiceEngine {
	try {
		return localStorage.getItem("brava-voice-engine") === "system" ? "system" : "natural";
	} catch {
		return "natural";
	}
}

/**
 * Speaks turn guidance. `steps[0]` is the manoeuvre ahead and the rest follow it: they are prepared
 * in the background as soon as the route is known, so each is ready before it is needed.
 */
export function useSpokenNavigation(steps: GuidanceStep[], distance: number | null, active: boolean, speedMs = 0) {
	const [muted, setMuted] = useState(() => localStorage.getItem("brava-guidance-muted") === "true");
	const [engine, setEngineState] = useState<VoiceEngine>(readEngine);
	// Which kind of prompt is being spoken now, so a volume change mid-sentence moves the right one.
	const speakingKind = useRef<VoiceKind>("guidance");
	// The last stage spoken for the turn ahead, so each stage is said once as the car closes in.
	const lastSpoken = useRef<{ key: string; band: Band } | null>(null);
	const lastTurnSpokenAt = useRef(0);
	// A notice (closure, faster route) waiting for a quiet moment, so it never talks over a turn.
	const pendingNotice = useRef<{ text: string; expires: number } | null>(null);
	const speedRef = useRef(speedMs);
	speedRef.current = speedMs;
	const request = useRef(0);
	// Turns that are not yet urgent wait until then, so they do not cut off "You have reached your stop".
	const holdTurnsUntil = useRef(0);
	// Set while a closing message ("You have arrived") plays after guidance has already stopped.
	const finishing = useRef(false);
	const distanceRef = useRef(distance);
	distanceRef.current = distance;
	const supported = true;
	const status = useSyncExternalStore(naturalVoice.subscribe, () => naturalVoice.status);
	const hasSystemVoice = useSyncExternalStore(onVoices, systemVoice);
	/** Why nothing can be said at all, or null when it can (or soon will be). */
	const silent = !hasSystemVoice && (engine === "system" || status === "missing" || status === "downloading" || status === "failed") ? whyNoDirections(engine, status) : null;

	const setEngine = useCallback((next: VoiceEngine) => {
		setEngineState(next);
		try { localStorage.setItem("brava-voice-engine", next); } catch { /* Keep the choice for this session. */ }
	}, []);

	/** How loud a prompt of this kind is right now: its own level, under the master volume where the app has to apply that itself. */
	const levelFor = (kind: VoiceKind) => voiceLevels.get()[kind] * appScale(masterVolume.get());
	useEffect(() => {
		const apply = () => naturalVoice.setVolume(levelFor(speakingKind.current));
		apply();
		const stops = [voiceLevels.subscribe(apply), masterVolume.subscribe(apply)];
		return () => stops.forEach((stop) => stop());
	}, []);

	// Load the natural voice shortly after startup so it is ready before the first trip.
	useEffect(() => {
		if (engine !== "natural") return;
		// Which voice is the driver's own choice, and this runs again when the driver changes.
		naturalVoice.reload();
		// Not while the map loads behind the opening screen: this reads 400 MB and keeps every processor core busy for a second or more.
		// Anything spoken before then loads it at once.
		const cancel = afterOpeningScreen(() => naturalVoice.load(), 1000, 15_000);
		// Its files are too big for the phone's data, so they are fetched by themselves only on the Wi-Fi chosen for downloads.
		const home = window.setInterval(() => {
			const chosen = localStorage.getItem(MUSIC_NETWORK_KEY) ?? "";
			if (naturalVoice.status !== "missing" || !chosen) return;
			void onNetwork(chosen).then((there) => { if (there) naturalVoice.download(); }, (): void => undefined);
		}, HOME_CHECK_MS);
		return () => { cancel(); window.clearInterval(home); };
	}, [engine]);

	// Make the phrases for the next few manoeuvres ahead of time, nearest first, in both the
	// "In 300 metres, …" and the close-up form.
	useEffect(() => {
		if (!active || engine !== "natural" || !steps.length) return;
		naturalVoice.load();
		const phrases: string[] = [];
		for (let i = 0; i < Math.min(PREPARE_AHEAD, steps.length); i++) {
			const away = i === 0 ? distanceRef.current : steps[i - 1].lengthM;
			// The reminder part-way along says a rounder, shorter distance than the first announcement.
			const reminder = away == null ? null : Math.min(away, thresholds(speedRef.current).reminder);
			phrases.push(...announcementParts(steps, i, "advance", away), ...announcementParts(steps, i, "advance", reminder), ...announcementParts(steps, i, "near", null));
		}
		naturalVoice.prepareAll([...new Set(phrases.filter(Boolean))]);
	}, [active, engine, steps]);

	const say = useCallback(async (parts: string[], kind: VoiceKind = "guidance") => {
		const token = ++request.current;
		stopSpeaking();
		speakingKind.current = kind;
		naturalVoice.setVolume(levelFor(kind));
		const text = parts.join(" ");
		// Only something the driver tapped to hear is reported on its button.
		const asked = kind === "messages";
		const report = (phase: "preparing" | "speaking" | null) => { if (asked && token === request.current) readAloudStatus.set(phase && { text, phase }); };
		readAloudStatus.set(asked ? { text, phase: "preparing" } : null);
		if (engine === "natural") {
			naturalVoice.load();
			// It may only just have been started. An instruction is given the same time for that as for being made.
			if (naturalVoice.status !== "ready") await naturalVoice.settled(asked ? WAIT_ASKED_MS : systemVoice() ? WAIT_MS : WAIT_ALONE_MS);
			if (token !== request.current) return;
			if (naturalVoice.status === "ready") {
				let release = (): void => undefined;
				const result = await naturalVoice.speak(parts, {
					withinMs: asked ? WAIT_ASKED_MS : systemVoice() ? WAIT_MS : WAIT_ALONE_MS, asReady: asked, leadSeconds: DUCK_LEAD_S,
					onStart: () => { release = audioDucking.begin(asked ? ASKED_DUCK_MS : undefined); report("speaking"); },
				});
				release();
				if (result === "spoken") report(null);
				// Said, or replaced by a newer announcement (or mute) while it was being made.
				if (result !== "late" || token !== request.current) return;
			}
			console.info(`[voice] natural voice is ${naturalVoice.status}, using the system voice: ${kind}`);
		}
		if (systemSpeak(text, levelFor(kind), () => report(null))) report("speaking");
		else if (asked) readAloudStatus.set({ text, phase: "failed", reason: engine === "natural" ? whySilent(naturalVoice) : "This computer has no system voice. Choose Natural in Settings, Sound." });
	}, [engine]);

	// Speaks something other than a turn instruction, unless the driver has muted guidance.
	// Said when it will not talk over a turn; otherwise held for up to 30 seconds and said at the next quiet moment.
	const announce = useCallback((text: string) => {
		if (!active || muted) return;
		if (quietForNotice(distanceRef.current, Date.now() - lastTurnSpokenAt.current)) void say([toSpeech(text)], "alerts");
		else pendingNotice.current = { text, expires: Date.now() + 30_000 };
	}, [active, muted, say]);

	// A closing message, said as guidance ends (it would otherwise be cut off by that).
	const finish = useCallback((text: string) => {
		if (muted) return;
		finishing.current = true;
		void say([toSpeech(text)]);
	}, [muted, say]);

	// Said at once, as the stop is reached. The turn ahead is announced again afterwards, in case this replaced it.
	const reachedStop = useCallback((text: string) => {
		if (muted) return;
		holdTurnsUntil.current = Date.now() + 4000;
		lastSpoken.current = null;
		void say([toSpeech(text)]);
	}, [muted, say]);

	// Plays a sample so the volume and voice can be judged from Settings, even when not navigating.
	const test = useCallback(() => { void say(["In 200 metres,", "Turn left onto Millstream Drive."]); }, [say]);

	// Reads text aloud on request (a phone message the driver tapped), at the Messages volume, whether or not guidance is muted.
	const readAloud = useCallback((text: string) => {
		if (!text.trim()) return;
		const now = readAloudStatus.get();
		// Tapped again while it is being read: stop.
		if (now?.text === text && now.phase !== "failed") { request.current++; stopSpeaking(); readAloudStatus.set(null); return; }
		void say([text], "messages");
	}, [say]);
	const testMessage = useCallback(() => { void say(["Message from Sam: running ten minutes late."], "messages"); }, [say]);

	// The same, for an alert, so its own volume can be judged.
	const testAlert = useCallback(() => { void say([toSpeech("There is a road closure on your route.")], "alerts"); }, [say]);

	// Says any text exactly as guidance would, for tuning pronunciation from the developer console.
	const sample = useCallback((text: string) => { void say(text.split(/(?<=[.!?])\s+/).map(toSpeech).filter(Boolean)); }, [say]);

	const speakFor = useCallback((stage: Stage) => {
		const parts = announcementParts(steps, 0, stage, distance);
		if (parts.length) { lastTurnSpokenAt.current = Date.now(); void say(parts); }
	}, [steps, distance, say]);

	const speak = useCallback(() => {
		if (!active) return;
		speakFor(distance != null && distance <= thresholds(speedRef.current).now ? "near" : "advance");
	}, [active, distance, speakFor]);

	useEffect(() => {
		localStorage.setItem("brava-guidance-muted", String(muted));
		if (active) finishing.current = false;
		if (!active || muted) {
			// Leave a closing message playing; everything else stops with guidance.
			if (!(finishing.current && !active && !muted)) {
				request.current++;
				stopSpeaking();
				readAloudStatus.set(null);
			}
			if (!active) { lastSpoken.current = null; pendingNotice.current = null; }
			return;
		}
		const current = steps[0];
		// Wait for the first distance reading, otherwise a trip that starts beside a turn announces it twice.
		if (!current || distance == null) return;
		const key = `${current.id}:${current.instruction}`;
		const first = lastSpoken.current?.key !== key;
		const band = bandFor(distance, speedRef.current, first);
		if (band !== "now" && Date.now() < holdTurnsUntil.current) return;
		if (shouldAnnounce(band, first ? null : lastSpoken.current!.band)) {
			lastSpoken.current = { key, band };
			speakFor(band === "now" ? "near" : "advance");
			return;
		}
		// Nothing due for the turn: say a held notice if the road is quiet.
		const waiting = pendingNotice.current;
		if (waiting) {
			if (Date.now() > waiting.expires) pendingNotice.current = null;
			else if (quietForNotice(distance, Date.now() - lastTurnSpokenAt.current)) { pendingNotice.current = null; void say([toSpeech(waiting.text)], "alerts"); }
		}
	}, [steps, distance, active, muted, speakFor, say]);

	useEffect(() => () => { request.current++; stopSpeaking(); }, []);

	return { muted, supported, silent, engine, setEngine, test, testAlert, readAloud, testMessage, speak, announce, finish, reachedStop, sample, toggleMute: () => setMuted((value) => !value) };
}
