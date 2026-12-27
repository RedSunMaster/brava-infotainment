// The message card and the notification list on the car screen, and the dock tiles that sit under them.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { ThemeProvider, createTheme } from "@mui/material/styles";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Loads a module and what it imports, with `stubs` (by the end of the import's name) in place of the real thing. */
function load(relative, stubs = {}, loaded = new Map()) {
	const path = resolve(root, relative);
	if (loaded.has(path)) return loaded.get(path).exports;
	const compiled = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2021 } }).outputText;
	const module = { exports: {} };
	loaded.set(path, module);
	const localRequire = name => {
		const stub = Object.keys(stubs).find(key => name.endsWith(key));
		if (stub) return stubs[stub];
		if (name.endsWith(".svg")) return () => React.createElement("svg");
		if (!name.startsWith(".")) return require(name);
		const target = resolve(dirname(path), name);
		return load([target, target + ".ts", target + ".tsx"].find(existsSync), stubs, loaded);
	};
	new Function("require", "module", "exports", compiled)(localRequire, module, module.exports);
	return module.exports;
}

/** The phone link with a pretend phone: `use()` is what a component would see now, `from(key)` a message arriving. */
function phone() {
	let send;
	const sent = [];
	globalThis.window = { electronPhone: { getState: async () => ({ connected: true, device: "Pixel", transport: "tcp", lastSeen: 1 }), dismiss() {}, markRead() {}, reply: (key, text) => sent.push([key, text]), onState: () => () => {}, onMessage(cb) { send = cb; return () => {}; } } };
	const { usePhoneLink } = load("src/hooks/usePhoneLink.ts", { react: { useEffect: run => { run(); }, useSyncExternalStore: (_, get) => get() }, notificationChime: { playChime() {} }, useMasterVolume: { voiceLevels: { get: () => ({ chime: 0 }) } } });
	usePhoneLink();
	const from = key => send({ t: "notif", key, app: "com.msg", appName: "Messages", title: key, text: "Hi", sender: key, kind: "message", time: Date.now(), canReply: true, alert: true });
	return { use: usePhoneLink, from, sent, result: (key, ok) => send({ t: "result", key, action: "reply", ok }) };
}

test("a second message does not take the card while a reply is being chosen", () => {
	const { use, from } = phone();
	from("Sam");
	use().startReplying("Sam");
	from("Alex");
	assert.equal(use().card.key, "Sam");
	assert.equal(use().replyingTo, "Sam");
	assert.equal(use().waiting, 1);
	assert.equal(use().items[0].key, "Alex", "it waits in the list");
	from("Sam"); // More from the same person leaves the answers up.
	assert.equal(use().replyingTo, "Sam");
});

test("backing out of a reply, or putting the card away, lets the next message show again", () => {
	const { use, from } = phone();
	from("Sam");
	use().startReplying("Sam");
	use().stopReplying();
	from("Alex");
	assert.equal(use().card.key, "Alex");
	use().startReplying("Alex");
	use().closeCard();
	assert.equal(use().replyingTo, null);
	from("Sam");
	assert.equal(use().card.key, "Sam");
	assert.equal(use().replyingTo, null, "the new card starts with its own buttons");
});

test("a reply being sent keeps its card, but one that fails after the card was put away does not block later messages", () => {
	const { use, from, sent, result } = phone();
	from("Sam");
	use().startReplying("Sam");
	use().sendReply("Sam", "On my way");
	from("Alex");
	assert.equal(use().card.key, "Sam");
	use().closeCard();
	result("Sam", false);
	from("Alex");
	assert.equal(use().card.key, "Alex");
	assert.deepEqual(sent, [["Sam", "On my way"]]);
});

test("the notification list starts below the guidance, clears a side dock and stops above the music", () => {
	const { phoneListPlace } = load("src/hooks/usePhoneListPlace.ts");
	// Turn card with lanes and the trip card end at 430 px; the dock is down the right edge.
	assert.deepEqual(phoneListPlace({ bottom: 429.6, paddingLeft: 24, paddingRight: 148 }, 1600), { top: 430, left: 24, right: 148, maxHeight: 1154 });
	// With the music library open there is only a strip of map left: still enough to read and close it.
	assert.equal(phoneListPlace({ bottom: 700, paddingLeft: 24, paddingRight: 24 }, 900).maxHeight, 320);
});

const theme = createTheme({ palette: { surface: { main: "#ffffff" } } });
const covers = (layout, props = {}) => {
	globalThis.localStorage = { getItem: key => (key === "brava-dock-layout" ? JSON.stringify(layout) : null), setItem() {} };
	delete globalThis.window;
	const keyboard = { hideKeyboard() {}, showKeyboard() {}, isVisible: false };
	const Controls = load("src/components/CarControls.tsx", { electron: { ipcRenderer: { send() {} } }, KeyboardContext: { useKeyboard: () => keyboard, useKeyboardActions: () => keyboard }, useSpotify: { useSpotify: () => ({ isConnected: false, track: null, volume: 50 }) } }).default;
	const html = renderToStaticMarkup(React.createElement(ThemeProvider, { theme }, React.createElement(Controls, { isDriving: false, panel: null, setPanel() {}, editing: false, onEditingChange() {}, ...props })));
	delete globalThis.localStorage;
	return [...html.matchAll(/data-dock-cover="([^"]+)"/g)].map(match => match[1]);
};
test("the hazard tape leaves the dock's volume, play and next tiles in reach", () => {
	assert.deepEqual(covers([{ id: "volume", span: 3 }, { id: "playPause", span: 1 }, { id: "nextTrack", span: 1 }, { id: "hazards", span: 1 }]), ["6-6"]);
	assert.deepEqual(covers([{ id: "fan", span: 4 }, { id: "volume", span: 3 }, { id: "ac", span: 1 }, { id: "hazards", span: 1 }], { side: "left" }), ["1-4", "8-9"]);
	assert.deepEqual(covers(null), ["1-13"], "the standard dock is covered from end to end");
	assert.deepEqual(covers(null, { editing: true }), [], "and not while it is being customised");
});
