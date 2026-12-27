/**
 * The phone link: notifications from the driver's phone, sent by the Brava Phone Link Android app.
 *
 * Messages are single lines of JSON ("JSON lines"), UTF-8, one message per line, so the same format works over Bluetooth
 * (RFCOMM) and over the TCP link used for development. Everything received is untrusted input: it is checked and cut to a
 * sensible size here before anything else sees it.
 *
 *   phone → car   {"t":"hello","v":2,"device":"Pixel 9"}
 *                 {"t":"notif","key":"…","app":"com.google.android.apps.messaging","appName":"Messages","title":"Sam","text":"Running late","sender":"Sam","conversation":null,"kind":"message","time":1760000000000,
 *                  "messages":[{"from":"Sam","text":"Running late","time":1760000000000,"me":false}],"canReply":true,"canMarkRead":true,"alert":true}
 *                 {"t":"gone","key":"…"}        the notification was dismissed on the phone
 *                 {"t":"result","key":"…","action":"reply","ok":true}   how a request from the car went
 *                 {"t":"icon","app":"com.facebook.orca","png":"iVBORw0…"}   an app's icon, before its first notification
 *                 {"t":"ping"}
 *   car → phone   {"t":"dismiss","key":"…"}     the driver dismissed it on the car screen
 *                 {"t":"read","key":"…"}        mark it read, with the app's own "Mark as read" button
 *                 {"t":"reply","key":"…","text":"On my way"}   reply with the app's own reply button
 *                 {"t":"pong"}
 *
 * Version 2 added messages, canReply, canMarkRead, alert, result, read and reply. A version 1 phone sends none of them, and
 * the car then alerts by the age of the notification and offers no reply.
 */
export const PROTOCOL_VERSION = 2;
/** A line longer than this is dropped; it is far more than any real notification needs. */
export const MAX_LINE = 32 * 1024;

export interface PhoneNotification {
	key: string;
	/** Android package name of the app that posted it. */
	app: string;
	appName: string;
	title: string;
	text: string;
	/** Who sent it, for messages. */
	sender: string | null;
	/** The chat or group, when it is not the same as the sender. */
	conversation: string | null;
	kind: "message" | "other";
	/** Milliseconds since 1970, as stamped by the phone. */
	time: number;
	/** A chat's latest messages, oldest first. Empty for anything else. */
	messages: ThreadMessage[];
	/** The app has a reply button the phone can press for us. */
	canReply: boolean;
	/** The app has a "Mark as read" button. */
	canMarkRead: boolean;
	/** Whether the phone itself would make itself heard for this (null from a version 1 phone, which does not say). */
	alert: boolean | null;
}

export interface ThreadMessage {
	/** Who sent it; null for the phone's owner. */
	from: string | null;
	text: string;
	time: number;
	/** Sent by the phone's owner (a reply). */
	me: boolean;
}

export type PhoneMessage =
	| { t: "hello"; v: number; device: string }
	| ({ t: "notif" } & PhoneNotification)
	| { t: "gone"; key: string }
	| { t: "result"; key: string; action: "reply" | "read"; ok: boolean }
	| { t: "icon"; app: string; png: string }
	| { t: "ping" };

export type CarMessage = { t: "dismiss"; key: string } | { t: "read"; key: string } | { t: "reply"; key: string; text: string } | { t: "pong" };

const LIMITS = { key: 300, app: 200, appName: 80, title: 200, text: 1000, sender: 100, conversation: 150, device: 80, reply: 500 } as const;
/** The longest icon accepted, in base64 characters (about 18 KB of PNG; the phone sends about 10). */
export const MAX_ICON = 24_000;
/** "PNG

" in base64: anything else is not an icon. */
const PNG_START = "iVBORw0KGgo";

/** How many of a conversation's messages are kept. */
export const MAX_THREAD = 6;

function text(value: unknown, max: number): string {
	// Control characters (other than ordinary spacing) have no business in a notification.
	// eslint-disable-next-line no-control-regex
	return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max) : "";
}
function optional(value: unknown, max: number): string | null {
	const cleaned = text(value, max).trim();
	return cleaned ? cleaned : null;
}

function thread(value: unknown, now: number): ThreadMessage[] {
	if (!Array.isArray(value)) return [];
	return value.slice(-MAX_THREAD).flatMap((item): ThreadMessage[] => {
		if (!item || typeof item !== "object") return [];
		const m = item as Record<string, unknown>;
		const body = text(m.text, LIMITS.text).trim();
		if (!body) return [];
		const me = m.me === true;
		const time = typeof m.time === "number" && Number.isFinite(m.time) && m.time > 0 ? Math.min(Math.trunc(m.time), now) : 0;
		return [{ from: me ? null : optional(m.from, LIMITS.sender), text: body, time, me }];
	});
}

/** A reply the driver chose, cleaned and cut to size. Null if there is nothing to send. */
export function replyText(value: string): string | null {
	const cleaned = text(value, LIMITS.reply).trim();
	return cleaned ? cleaned : null;
}

/** Reads one line from the phone. Returns null for anything that is not a well-formed, known message. */
export function parsePhoneMessage(line: string, now: number = Date.now()): PhoneMessage | null {
	if (line.length > MAX_LINE) return null;
	let data: unknown;
	try { data = JSON.parse(line); } catch { return null; }
	if (!data || typeof data !== "object") return null;
	const m = data as Record<string, unknown>;
	switch (m.t) {
		case "hello": {
			const v = typeof m.v === "number" && Number.isFinite(m.v) ? Math.trunc(m.v) : 0;
			return v >= 1 ? { t: "hello", v, device: text(m.device, LIMITS.device).trim() || "Phone" } : null;
		}
		case "ping": return { t: "ping" };
		case "gone": {
			const key = text(m.key, LIMITS.key);
			return key ? { t: "gone", key } : null;
		}
		case "icon": {
			const app = text(m.app, LIMITS.app);
			const png = typeof m.png === "string" ? m.png : "";
			if (!app || png.length > MAX_ICON || !png.startsWith(PNG_START) || !/^[A-Za-z0-9+/]+={0,2}$/.test(png)) return null;
			return { t: "icon", app, png };
		}
		case "result": {
			const key = text(m.key, LIMITS.key);
			if (!key || (m.action !== "reply" && m.action !== "read")) return null;
			return { t: "result", key, action: m.action, ok: m.ok === true };
		}
		case "notif": {
			const key = text(m.key, LIMITS.key);
			if (!key) return null;
			const time = typeof m.time === "number" && Number.isFinite(m.time) && m.time > 0 ? Math.trunc(m.time) : now;
			return {
				t: "notif",
				key,
				app: text(m.app, LIMITS.app),
				appName: text(m.appName, LIMITS.appName).trim() || text(m.app, LIMITS.appName),
				title: text(m.title, LIMITS.title),
				text: text(m.text, LIMITS.text),
				sender: optional(m.sender, LIMITS.sender),
				conversation: optional(m.conversation, LIMITS.conversation),
				kind: m.kind === "message" ? "message" : "other",
				// A phone with a wrong clock must not put a notification in the future.
				time: Math.min(time, now),
				messages: thread(m.messages, now),
				canReply: m.canReply === true,
				canMarkRead: m.canMarkRead === true,
				alert: typeof m.alert === "boolean" ? m.alert : null,
			};
		}
		default: return null;
	}
}

export function frame(message: CarMessage): string { return JSON.stringify(message) + "\n"; }

/** Turns arriving chunks of bytes-as-text into whole lines. Overlong lines are skipped, not buffered without limit. */
export function createLineSplitter(onLine: (line: string) => void, maxLine: number = MAX_LINE) {
	let buffer = "";
	let skipping = false;
	return (chunk: string) => {
		buffer += chunk;
		for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
			const line = buffer.slice(0, end).replace(/\r$/, "");
			buffer = buffer.slice(end + 1);
			if (skipping) skipping = false;
			else if (line.length <= maxLine && line.trim()) onLine(line);
		}
		if (buffer.length > maxLine) { buffer = ""; skipping = true; }
	};
}

export interface StoredNotification extends PhoneNotification { read: boolean }
export interface NotificationState { items: StoredNotification[]; unread: number }

/** The newest-first list of what has arrived, leaving out apps the driver has switched off. */
export function createNotificationStore(options: { max?: number; isAllowed?: (app: string) => boolean } = {}) {
	const max = options.max ?? 50;
	let items: StoredNotification[] = [];
	let state: NotificationState = { items, unread: 0 };
	const listeners = new Set<() => void>();
	const commit = () => { state = { items, unread: items.filter((item) => !item.read).length }; listeners.forEach((listener) => listener()); };
	return {
		get: () => state,
		subscribe(listener: () => void): () => void { listeners.add(listener); return () => listeners.delete(listener); },
		/** Adds or updates (the same key again is an edited notification, such as a new message in a chat). Returns the stored one, or null if the app is not allowed. */
		add(notification: PhoneNotification): StoredNotification | null {
			if (options.isAllowed && !options.isAllowed(notification.app)) return null;
			// An update that the phone does not alert for (the driver's own reply showing up, an unchanged re-post) keeps
			// whether it had been read; anything new is unread again. A version 1 phone does not say, so compare the newest message.
			const before = items.find((item) => item.key === notification.key);
			// One the phone does not alert for, arriving for the first time, was already on the phone (sent again as the link came
			// up): it is listed but does not count as new, or every start of the car would show a count of old ones.
			const stored: StoredNotification = { ...notification, read: before ? before.read && (notification.alert === false || (notification.alert === null && sameNewest(before, notification))) : notification.alert === false };
			items = [stored, ...items.filter((item) => item.key !== notification.key)].sort((a, b) => b.time - a.time).slice(0, max);
			commit();
			return stored;
		},
		remove(key: string): void {
			if (!items.some((item) => item.key === key)) return;
			items = items.filter((item) => item.key !== key);
			commit();
		},
		markRead(key: string): void {
			if (!items.some((item) => item.key === key && !item.read)) return;
			items = items.map((item) => (item.key === key ? { ...item, read: true } : item));
			commit();
		},
		markAllRead(): void {
			if (!items.some((item) => !item.read)) return;
			items = items.map((item) => ({ ...item, read: true }));
			commit();
		},
		clear(): void { if (items.length) { items = []; commit(); } },
	};
}
export type NotificationStore = ReturnType<typeof createNotificationStore>;

function newestFromOthers(n: PhoneNotification): string {
	const last = [...(n.messages ?? [])].reverse().find((message) => !message.me);
	return last ? `${last.time}:${last.text}` : n.text;
}
function sameNewest(a: PhoneNotification, b: PhoneNotification): boolean { return newestFromOthers(a) === newestFromOthers(b); }

/** The messages since the driver last replied: what is new to them in a chat. All of it when they have not replied. */
export function unreadMessages(n: PhoneNotification): ThreadMessage[] {
	const messages = n.messages ?? [];
	const lastMine = messages.map((message) => message.me).lastIndexOf(true);
	return messages.slice(lastMine + 1);
}

/** Who a notification is from, in a word or two: the sender of a message, otherwise its title or app. */
export function whoFrom(n: PhoneNotification): string {
	return (n.kind === "message" ? n.sender ?? n.title : n.title) || n.appName;
}

/** Whether an arriving notification should alert (pop up and chime, subject to the driver's settings). */
export function alertDue(n: Pick<PhoneNotification, "alert" | "time">, now: number): boolean {
	// The phone knows best when it says; a version 1 phone does not, so go by age as before.
	return n.alert !== false && popupDue(n.time, now);
}

/** The replies offered on the car screen. Short enough to pick at a glance; they go through the chat app as typed. */
export const QUICK_REPLIES = ["Driving, I'll reply soon", "On my way", "Running a bit late", "Can't talk now, I'll call you soon", "OK 👍"] as const;

/** How long ago, in the few words a glance needs: "now", "5 min", "2 h", then the day. */
export function timeAgo(time: number, now: number = Date.now()): string {
	const minutes = Math.max(0, Math.floor((now - time) / 60_000));
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} h`;
	return new Date(time).toLocaleDateString("en-NZ", { weekday: "short" });
}

/** What the voice says when the driver taps Read on a notification. Links and pictures are not read out. */
export function spokenNotification(n: PhoneNotification): string {
	const clean = (value: string) => value
		.replace(/https?:\/\/\S+/gi, "a link")
		.replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, "")
		.replace(/\s+/g, " ")
		.trim();
	const text = clean(n.text);
	if (n.kind === "message") {
		const who = clean(n.sender ?? n.title) || "Someone";
		const group = n.conversation ? clean(n.conversation) : "";
		const fresh = unreadMessages(n).filter((message) => clean(message.text));
		if (fresh.length > 1) {
			// Several messages: read them in order, naming the sender only when it changes.
			let previous = "";
			const parts = fresh.map((message) => {
				const name = clean(message.from ?? "") || who;
				const said = name === previous ? clean(message.text) : `${name}: ${clean(message.text)}`;
				previous = name;
				return said;
			});
			return `${fresh.length} messages ${group ? `in ${group}` : `from ${who}`}. ${parts.join(". ")}`;
		}
		const from = group && group !== who ? `${who} in ${group}` : who;
		// A full stop, not a colon: the voice starts on the first sentence while it makes the rest.
		return text ? `Message from ${from}. ${text}` : `Message from ${from}.`;
	}
	const title = clean(n.title);
	return [clean(n.appName), [title, text].filter(Boolean).join(". ")].filter(Boolean).join(": ");
}

/** Notifications older than this when they arrive (the phone re-sending what was already showing) do not chime. */
export const CHIME_MAX_AGE_MS = 30_000;
/** At most one chime this often, so a burst of notifications is one sound, not a rattle. */
export const CHIME_MIN_GAP_MS = 2_000;

/**
 * Whether an arriving notification should pop up over the map. Not for ones the phone is only re-sending because the link has
 * just come up (it sends everything still showing): at every start of the car those popped up one after another.
 */
export function popupDue(time: number, now: number): boolean {
	return now - time <= CHIME_MAX_AGE_MS;
}

/** Whether an arriving notification should play the chime. `ducked` is true while a spoken prompt is being said. */
export function chimeDue(input: { muted: boolean; level: number; ducked: boolean; time: number; now: number; lastChime: number | null }): boolean {
	if (input.muted || input.level <= 0 || input.ducked) return false;
	if (input.now - input.time > CHIME_MAX_AGE_MS) return false;
	return input.lastChime === null || input.now - input.lastChime >= CHIME_MIN_GAP_MS;
}
