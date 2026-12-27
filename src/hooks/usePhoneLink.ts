import { useEffect, useSyncExternalStore } from "react";
import { alertDue, chimeDue, createNotificationStore, parsePhoneMessage, replyText, type StoredNotification } from "../lib/phoneLink";
import { audioDucking } from "../lib/audioDucking";
import { playChime } from "../lib/notificationChime";
import { voiceLevels } from "./useMasterVolume";
import { createPhoneSettings } from "../lib/phoneSettings";

/** What the main process reports about the connection to the phone (see phoneLinkMain.ts). */
export interface PhoneLinkState { connected: boolean; device: string | null; transport: "tcp" | "bluetooth" | null; lastSeen: number | null }

interface ElectronPhone {
	getState(): Promise<PhoneLinkState>;
	dismiss(key: string): void;
	markRead?(key: string): void;
	reply?(key: string, text: string): void;
	onState(cb: (state: PhoneLinkState) => void): () => void;
	onMessage(cb: (message: unknown) => void): () => void;
}
const bridge = (): ElectronPhone | null => (typeof window === "undefined" ? null : ((window as unknown as { electronPhone?: ElectronPhone }).electronPhone ?? null));
const storage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

const SEEN_KEY = "brava-phone-seen";
/** With no answer from the phone in this long, a reply is reported as not sent. */
const REPLY_TIMEOUT_MS = 10_000;
/** How long "Sent" stays on the card before it closes. */
const SENT_MS = 2_500;

export const phoneSettings = createPhoneSettings(storage());
export const phoneNotifications = createNotificationStore({ isAllowed: phoneSettings.isAllowed });

/** Where a reply from the car has got to. */
export type ReplyState = { key: string; text: string; status: "sending" | "sent" | "failed" };

// ── Shared state, outside React so every part of the screen sees the same thing ──
interface Shared {
	link: PhoneLinkState;
	/** The notification shown on the card above the music, waiting for the driver. */
	card: string | null;
	/** How many alerting notifications arrived while the card was already up, not counting the one on it. */
	waiting: number;
	/** The notification on the card whose ready-made replies are showing. */
	replyingTo: string | null;
	reply: ReplyState | null;
	/** Each app's icon from the phone, as an image address, by package name. */
	icons: Record<string, string>;
}
let shared: Shared = { link: { connected: false, device: null, transport: null, lastSeen: null }, card: null, waiting: 0, replyingTo: null, reply: null, icons: {} };
/** A phone with hundreds of apps cannot grow this without limit. */
const MAX_ICONS = 150;
const listeners = new Set<() => void>();
const update = (next: Partial<Shared>) => { shared = { ...shared, ...next }; listeners.forEach((listener) => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };

/** Heard on the car but not yet marked read on the phone: done when the driver moves on, so it does not vanish mid-glance. */
const heardNotSettled = new Set<string>();
let replyTimer: ReturnType<typeof setTimeout> | null = null;
let lastChime: number | null = null;

function markSeen() { try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* Not remembered. */ } }
const seen = (): boolean => { try { return localStorage.getItem(SEEN_KEY) === "1"; } catch { return false; } };
const find = (key: string): StoredNotification | undefined => phoneNotifications.get().items.find((item) => item.key === key);

/** Marks it read on the phone too (with the app's own button), if it was heard here and the app has one. */
function settle(key: string) {
	if (!heardNotSettled.delete(key)) return;
	if (find(key)?.canMarkRead) bridge()?.markRead?.(key);
}

function closeCard() {
	if (shared.card) settle(shared.card);
	update({ card: null, waiting: 0, replyingTo: null, reply: shared.reply?.status === "sending" ? shared.reply : null });
}

/** Puts the ready-made replies away without sending one. */
function stopReplying() { if (shared.replyingTo) update({ replyingTo: null }); }

function finishReply(key: string, ok: boolean) {
	if (shared.reply?.key !== key || shared.reply.status !== "sending") return;
	if (replyTimer) { clearTimeout(replyTimer); replyTimer = null; }
	if (!ok) { update({ reply: { ...shared.reply, status: "failed" } }); return; }
	phoneNotifications.markRead(key);
	heardNotSettled.delete(key); // Replying marks a chat read in the app itself.
	update({ reply: { ...shared.reply, status: "sent" } });
	setTimeout(() => {
		if (shared.reply?.key !== key || shared.reply.status !== "sent") return;
		update({ reply: null, ...(shared.card === key ? { card: null, waiting: 0, replyingTo: null } : {}) });
	}, SENT_MS);
}

let started = false;
function start() {
	const electron = bridge();
	if (started || !electron) return;
	started = true;
	const onLink = (state: PhoneLinkState) => { if (state.connected) markSeen(); update({ link: state }); };
	void electron.getState().then(onLink).catch((): void => undefined);
	electron.onState(onLink);
	electron.onMessage((raw) => {
		// The main process has already checked it; checking again costs nothing and keeps this safe on its own.
		const message = parsePhoneMessage(JSON.stringify(raw));
		if (!message) return;
		if (message.t === "notif") {
			phoneSettings.noteApp(message.app, message.appName);
			const stored = phoneNotifications.add(message);
			const now = Date.now();
			if (!stored || !alertDue(stored, now)) return;
			if (phoneSettings.get().toasts) {
				if (shared.card && shared.card !== stored.key) update({ waiting: shared.waiting + 1 });
				// A reply being chosen or sent keeps its card, so the buttons do not change under a finger; the new one waits in the list and on the count.
				const replying = shared.card !== null && (shared.replyingTo === shared.card || shared.reply?.key === shared.card);
				if (!replying) update({ card: stored.key, replyingTo: null });
			}
			const level = voiceLevels.get().chime;
			if (chimeDue({ muted: phoneSettings.get().chimeMuted, level, ducked: audioDucking.ducked, time: stored.time, now, lastChime })) { lastChime = now; playChime(level); }
		} else if (message.t === "gone") {
			heardNotSettled.delete(message.key);
			phoneNotifications.remove(message.key);
			if (shared.card === message.key && shared.reply?.key !== message.key) update({ card: null, waiting: 0, replyingTo: null });
		} else if (message.t === "icon") {
			const url = `data:image/png;base64,${message.png}`;
			if (shared.icons[message.app] === url || (!(message.app in shared.icons) && Object.keys(shared.icons).length >= MAX_ICONS)) return;
			update({ icons: { ...shared.icons, [message.app]: url } });
		} else if (message.t === "result" && message.action === "reply") {
			finishReply(message.key, message.ok);
		}
	});
}

export function usePhoneLink() {
	useEffect(() => { start(); phoneSettings.reload(); }, []);
	const state = useSyncExternalStore(subscribe, () => shared, () => shared);
	const list = useSyncExternalStore(phoneNotifications.subscribe, phoneNotifications.get, phoneNotifications.get);
	const settings = useSyncExternalStore(phoneSettings.subscribe, phoneSettings.get, phoneSettings.get);
	const card = state.card ? list.items.find((item) => item.key === state.card) ?? null : null;
	return {
		/** False on a computer with no phone link at all (such as a development PC). */
		available: bridge() !== null,
		/** Worth showing: connected now, or connected at some time before. */
		visible: bridge() !== null && (state.link.connected || seen()),
		connection: state.link,
		items: list.items,
		unread: list.unread,
		/** The notification waiting on the card above the music, and how many more came in behind it. */
		card,
		waiting: state.waiting,
		/** The notification whose ready-made replies are showing on the card. */
		replyingTo: state.replyingTo,
		reply: state.reply,
		/** The icon of an app (by package name), if the phone has sent it. */
		icons: state.icons,
		settings,
		/** The driver has heard it (or read it on screen): read here now, and on the phone once they move on. */
		heard(key: string) { phoneNotifications.markRead(key); heardNotSettled.add(key); },
		/** Puts the card away. Heard ones are marked read on the phone; the rest stay unread for later. */
		closeCard,
		/** Shows a notification on the card (from the list). */
		showOnCard(key: string) { update({ card: key, waiting: 0, replyingTo: null }); },
		/** Shows the ready-made replies on the card, which then keeps its place until one is sent or the driver backs out. */
		startReplying(key: string) { if (shared.card === key) update({ replyingTo: key }); },
		stopReplying,
		/** Marks every heard one read on the phone, such as when the list is closed. Not the one on the card, which is still being dealt with. */
		settleAll() { [...heardNotSettled].filter((key) => key !== shared.card).forEach(settle); },
		/** Sends a reply through the chat app on the phone. The card shows how it went. */
		sendReply(key: string, text: string) {
			const reply = replyText(text);
			const electron = bridge();
			if (!reply || !electron?.reply) return;
			if (replyTimer) clearTimeout(replyTimer);
			update({ reply: { key, text: reply, status: "sending" } });
			electron.reply(key, reply);
			replyTimer = setTimeout(() => finishReply(key, false), REPLY_TIMEOUT_MS);
		},
		clearReply() { if (shared.reply?.status !== "sending") update({ reply: null }); },
		/** Removes it here, and on the phone. */
		dismiss(key: string) {
			heardNotSettled.delete(key);
			phoneNotifications.remove(key);
			if (shared.card === key) update({ card: null, waiting: 0, replyingTo: null });
			bridge()?.dismiss(key);
		},
		clearAll() {
			heardNotSettled.clear();
			phoneNotifications.get().items.forEach((item) => bridge()?.dismiss(item.key));
			phoneNotifications.clear();
			update({ card: null, waiting: 0, replyingTo: null });
		},
		setToasts: phoneSettings.setToasts,
		setShowText: phoneSettings.setShowText,
		setChimeMuted: phoneSettings.setChimeMuted,
		setBlocked: phoneSettings.setBlocked,
	};
}
