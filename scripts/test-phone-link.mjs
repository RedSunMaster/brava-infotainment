import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const load = async name => {
	const source = await readFile(new URL(`../src/${name}.ts`, import.meta.url), "utf8");
	const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
	return import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
};
const { parsePhoneMessage, createLineSplitter, createNotificationStore, frame, timeAgo, spokenNotification, chimeDue, popupDue, alertDue, unreadMessages, whoFrom, replyText } = await load("lib/phoneLink");
const { createPhoneSettings, readPhoneSettings } = await load("lib/phoneSettings");
const memory = (data = {}) => ({ data, getItem(k) { return k in data ? data[k] : null; }, setItem(k, v) { data[k] = String(v); } });
const notif = (extra = {}) => ({ t: "notif", key: "k1", app: "com.msg", appName: "Messages", title: "Sam", text: "Running late", sender: "Sam", kind: "message", time: 1000, ...extra });

test("a message notification is read in full", () => {
	assert.deepEqual(parsePhoneMessage(JSON.stringify(notif()), 5000), { ...notif(), conversation: null, messages: [], canReply: false, canMarkRead: false, alert: null });
});
test("junk, unknown types and missing keys are refused", () => {
	for (const line of ["", "nope", "[]", "null", '{"t":"unknown"}', '{"t":"notif"}', '{"t":"gone"}', '{"t":"hello"}', '{"t":"hello","v":0}']) assert.equal(parsePhoneMessage(line), null, line);
});
test("text is cleaned and cut, and a wrong clock cannot put a notification in the future", () => {
	const m = parsePhoneMessage(JSON.stringify(notif({ title: "a\u0000b" + "x".repeat(500), time: 99999 })), 5000);
	assert.equal(m.title.startsWith("ab"), true);
	assert.equal(m.title.length, 200);
	assert.equal(m.time, 5000);
});
test("an unknown kind is treated as other", () => {
	assert.equal(parsePhoneMessage(JSON.stringify(notif({ kind: "weird" })), 5000).kind, "other");
});
test("the line splitter joins chunks, handles CRLF and skips overlong lines", () => {
	const lines = [];
	const feed = createLineSplitter((l) => lines.push(l), 20);
	feed('{"a":1}\r\n{"b"');
	feed(':2}\n\n');
	feed("x".repeat(50));
	feed("y".repeat(10) + "\n" + '{"c":3}\n');
	assert.deepEqual(lines, ['{"a":1}', '{"b":2}', '{"c":3}']);
});
test("the store keeps newest first, updates by key, counts unread and removes", () => {
	const store = createNotificationStore({ max: 3 });
	store.add({ ...notif({ key: "a", time: 1 }) });
	store.add({ ...notif({ key: "b", time: 3 }) });
	store.add({ ...notif({ key: "a", time: 2, text: "edited" }) });
	assert.deepEqual(store.get().items.map((i) => [i.key, i.text]), [["b", "Running late"], ["a", "edited"]]);
	assert.equal(store.get().unread, 2);
	store.markAllRead();
	assert.equal(store.get().unread, 0);
	store.remove("b");
	assert.equal(store.get().items.length, 1);
	for (const k of ["c", "d", "e"]) store.add(notif({ key: k, time: 10 }));
	assert.equal(store.get().items.length, 3);
});
test("only allowed apps get in", () => {
	const store = createNotificationStore({ isAllowed: (app) => app === "com.msg" });
	assert.ok(store.add(notif()));
	assert.equal(store.add(notif({ key: "z", app: "com.game" })), null);
});
test("messages to the phone are one line", () => {
	assert.equal(frame({ t: "dismiss", key: "k" }), '{"t":"dismiss","key":"k"}\n');
});

test("time ago is short", () => {
	const now = 10 * 3_600_000;
	assert.equal(timeAgo(now - 20_000, now), "now");
	assert.equal(timeAgo(now - 5 * 60_000, now), "5 min");
	assert.equal(timeAgo(now - 3 * 3_600_000, now), "3 h");
	assert.equal(timeAgo(now + 60_000, now), "now");
});
test("what is read aloud: who, where, and no links or pictures", () => {
	assert.equal(spokenNotification(notif({ text: "Running late 😀 see https://x.co/a" })), "Message from Sam: Running late see a link");
	assert.equal(spokenNotification(notif({ conversation: "Family", sender: "Sam" })), "Message from Sam in Family: Running late");
	assert.equal(spokenNotification(notif({ conversation: "Sam", sender: "Sam" })), "Message from Sam: Running late");
	assert.equal(spokenNotification(notif({ kind: "other", appName: "Calendar", title: "Dentist", text: "3 pm" })), "Calendar: Dentist. 3 pm");
	assert.equal(spokenNotification(notif({ text: "", sender: null, title: "" })), "Message from Someone.");
});
test("phone settings default sensibly, survive bad data, and remember apps", () => {
	assert.deepEqual(readPhoneSettings(memory({ "brava-phone-settings": "garbage" })), { toasts: true, showText: true, chimeMuted: false, blocked: [], apps: {} });
	const store = memory();
	const settings = createPhoneSettings(store);
	settings.setShowText(false);
	settings.noteApp("com.game", "Game");
	settings.setBlocked("com.game", true);
	assert.equal(settings.isAllowed("com.game"), false);
	const again = createPhoneSettings(store).get();
	assert.deepEqual([again.showText, again.blocked, again.apps], [false, ["com.game"], { "com.game": "Game" }]);
	settings.setBlocked("com.game", false);
	assert.equal(settings.isAllowed("com.game"), true);
});

const due = (extra = {}) => chimeDue({ muted: false, level: 0.6, ducked: false, time: 100_000, now: 100_500, lastChime: null, ...extra });
test("a fresh notification chimes", () => assert.equal(due(), true));
test("no chime when muted, at zero volume or while a prompt is being spoken", () => {
	assert.equal(due({ muted: true }), false);
	assert.equal(due({ level: 0 }), false);
	assert.equal(due({ ducked: true }), false);
});
test("no chime for a notification the phone is only re-sending, or in a burst", () => {
	assert.equal(due({ now: 100_000 + 31_000 }), false);
	assert.equal(due({ lastChime: 99_000 }), false);
	assert.equal(due({ lastChime: 97_000 }), true);
});
test("the chime is on by default and mute is remembered", () => {
	const data = {};
	const s = createPhoneSettings(memory(data));
	assert.equal(s.get().chimeMuted, false);
	s.setChimeMuted(true);
	assert.equal(readPhoneSettings(memory(data)).chimeMuted, true);
});
test("only a fresh notification pops up, not ones re-sent when the link comes up", () => {
	assert.equal(popupDue(100_000, 100_500), true);
	assert.equal(popupDue(100_000, 100_000 + 30_000), true);
	assert.equal(popupDue(100_000, 100_000 + 30_001), false);
	assert.equal(popupDue(100_000, 100_000 + 3_600_000), false);
});

const thread = (...messages) => messages.map(([from, text, time]) => (from === null ? { from: null, text, time, me: true } : { from, text, time, me: false }));
test("protocol 2: a conversation, what the phone can do with it, and whether it alerts", () => {
	const line = JSON.stringify(notif({ messages: [{ from: "Sam", text: "Hi", time: 900, me: false }, { from: "x", text: "Yo", time: 950, me: true }, { text: "" }, "junk", { from: "Sam", text: "Late", time: 99999 }], canReply: true, canMarkRead: true, alert: true }));
	const m = parsePhoneMessage(line, 5000);
	assert.deepEqual(m.messages, [{ from: "Sam", text: "Hi", time: 900, me: false }, { from: null, text: "Yo", time: 950, me: true }, { from: "Sam", text: "Late", time: 5000, me: false }]);
	assert.equal(m.canReply, true);
	assert.equal(m.canMarkRead, true);
	assert.equal(m.alert, true);
	const many = parsePhoneMessage(JSON.stringify(notif({ messages: Array.from({ length: 20 }, (_, i) => ({ from: "A", text: String(i), time: i + 1 })) })), 5000);
	assert.equal(many.messages.length, 6);
	assert.equal(many.messages[5].text, "19");
});
test("results from the phone are read; anything odd is refused", () => {
	assert.deepEqual(parsePhoneMessage('{"t":"result","key":"k","action":"reply","ok":true}'), { t: "result", key: "k", action: "reply", ok: true });
	assert.deepEqual(parsePhoneMessage('{"t":"result","key":"k","action":"read","ok":"yes"}'), { t: "result", key: "k", action: "read", ok: false });
	assert.equal(parsePhoneMessage('{"t":"result","key":"k","action":"delete","ok":true}'), null);
	assert.equal(parsePhoneMessage('{"t":"result","action":"reply","ok":true}'), null);
});
test("the car alerts when the phone says so, and by age for an older phone", () => {
	assert.equal(alertDue({ alert: true, time: 1000 }, 2000), true);
	assert.equal(alertDue({ alert: false, time: 1000 }, 2000), false);
	assert.equal(alertDue({ alert: null, time: 1000 }, 2000), true);
	assert.equal(alertDue({ alert: null, time: 1000 }, 1000 + 60_000), false);
	assert.equal(alertDue({ alert: true, time: 1000 }, 1000 + 60_000), false);
});
test("what is new in a chat is what came after the driver last replied", () => {
	const n = notif({ messages: thread(["Sam", "a", 1], [null, "ok", 2], ["Sam", "b", 3], ["Sam", "c", 4]) });
	assert.deepEqual(unreadMessages(n).map((m) => m.text), ["b", "c"]);
	assert.deepEqual(unreadMessages(notif({ messages: thread(["Sam", "a", 1]) })).map((m) => m.text), ["a"]);
	assert.deepEqual(unreadMessages(notif({ messages: thread(["Sam", "a", 1], [null, "ok", 2]) })), []);
});
test("several new messages are read in order, naming each sender once", () => {
	assert.equal(spokenNotification(notif({ messages: thread(["Sam", "Hi", 1], ["Sam", "Running late 😀", 2]) })), "2 messages from Sam. Sam: Hi. Running late");
	assert.equal(spokenNotification(notif({ sender: "Mum", conversation: "Family", messages: thread(["Dad", "Dinner at 6", 1], ["Mum", "Bring bread", 2], ["Mum", "And milk", 3]) })), "3 messages in Family. Dad: Dinner at 6. Mum: Bring bread. And milk");
	// One new message after the driver's reply reads as before.
	assert.equal(spokenNotification(notif({ text: "Thanks", messages: thread(["Sam", "Hi", 1], [null, "On my way", 2], ["Sam", "Thanks", 3]) })), "Message from Sam: Thanks");
});
test("who a notification is from", () => {
	assert.equal(whoFrom(notif()), "Sam");
	assert.equal(whoFrom(notif({ sender: null, title: "" })), "Messages");
	assert.equal(whoFrom(notif({ kind: "other", title: "Dentist" })), "Dentist");
});
test("a reply is cleaned and cut; an empty one is not sent", () => {
	assert.equal(replyText("  On my way   "), "On my way");
	assert.equal(replyText("   "), null);
	assert.equal(replyText("x".repeat(900)).length, 500);
});
test("the driver's own reply showing up keeps the chat read; a new message makes it unread", () => {
	const store = createNotificationStore();
	store.add({ ...notif({ messages: thread(["Sam", "Hi", 1]), alert: true }), conversation: null });
	store.markRead("k1");
	store.add({ ...notif({ messages: thread(["Sam", "Hi", 1], [null, "On my way", 2]), alert: false }), conversation: null });
	assert.equal(store.get().unread, 0);
	store.add({ ...notif({ messages: thread(["Sam", "Hi", 1], [null, "On my way", 2], ["Sam", "Great", 3]), alert: true }), conversation: null });
	assert.equal(store.get().unread, 1);
});
test("ones already on the phone when the link comes up are listed but do not count as new", () => {
	const store = createNotificationStore();
	store.add({ ...notif({ key: "old", alert: false }), conversation: null });
	store.add({ ...notif({ key: "v1" }), conversation: null, alert: null });
	store.add({ ...notif({ key: "new", alert: true }), conversation: null });
	assert.equal(store.get().items.length, 3);
	assert.deepEqual(store.get().items.filter((item) => !item.read).map((item) => item.key).sort(), ["new", "v1"]);
});
test("an app icon is accepted only as a real PNG of sensible size", () => {
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
	assert.deepEqual(parsePhoneMessage(JSON.stringify({ t: "icon", app: "com.msg", png })), { t: "icon", app: "com.msg", png });
	assert.equal(parsePhoneMessage(JSON.stringify({ t: "icon", app: "com.msg", png: "PHN2Zz48L3N2Zz4=" })), null, "not a PNG");
	assert.equal(parsePhoneMessage(JSON.stringify({ t: "icon", app: "com.msg", png: png + "\"><script>" })), null, "not base64");
	assert.equal(parsePhoneMessage(JSON.stringify({ t: "icon", app: "com.msg", png: png + "A".repeat(30_000) })), null, "too big");
	assert.equal(parsePhoneMessage(JSON.stringify({ t: "icon", png })), null, "no app");
});
