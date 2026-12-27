// The search panel without a screen: a very small stand-in for React, with everything drawn left as names and props.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(done => setImmediate(done)); };
function mount(props, stubs, name = "DestinationSearch") {
	const slots = [], loaded = new Map();
	let at = 0, dirty = false, value, pending = [];
	const slot = make => { const i = at++; return slots[i] ??= make(); };
	const changed = (a, b) => !a || !b || a.some((item, i) => !Object.is(item, b[i]));
	const React = {
		__esModule: true, createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(9) }),
		useState(initial) { const s = slot(() => { const s = { value: typeof initial === "function" ? initial() : initial }; s.set = next => { s.value = typeof next === "function" ? next(s.value) : next; if (!dirty) { dirty = true; queueMicrotask(render); } }; return s; }); return [s.value, s.set]; },
		useRef: initial => slot(() => ({ current: initial })),
		useEffect(fn, deps) { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.deps = deps; pending.push(() => { s.stop?.(); s.stop = fn(); }); } },
	};
	React.default = React;
	const load = path => {
		if (loaded.has(path)) return loaded.get(path).exports;
		const js = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
		const module = { exports: {} };
		loaded.set(path, module);
		const localRequire = name => {
			if (name === "react") return React;
			const key = Object.keys(stubs).find(key => name.endsWith(key));
			if (key) return stubs[key];
			if (name.startsWith("@mui/icons-material/") || name === "./DriveButton") return { __esModule: true, default: basename(name) };
			if (name.startsWith("@mui/")) return new Proxy({}, { get: (_, key) => key });
			const target = resolve(dirname(path), name);
			return load([target + ".ts", target + ".tsx"].find(existsSync));
		};
		new Function("require", "module", "exports", js)(localRequire, module, module.exports);
		return module.exports;
	};
	const Component = load(resolve(root, `src/components/${name}.tsx`)).default;
	function render() { dirty = false; at = 0; value = Component(props); const run = pending; pending = []; run.forEach(effect => effect()); }
	render();
	const all = node => !node || typeof node !== "object" ? [] : [node, ...node.children.flatMap(all), ...all(node.props.action ?? null)];
	const text = node => typeof node === "object" && node ? node.children.map(text).join("") : typeof node === "string" ? node : "";
	return { all: () => all(value), text: () => text(value), row: words => all(value).find(node => node.type === "ListItemButton" && text(node).includes(words)), button: words => all(value).find(node => node.type === "DriveButton" && (text(node) === words || node.props["aria-label"] === words)) };
}
const keyboard = { showKeyboard() {}, hideKeyboard() {}, isVisible: false };
const stubs = { "lib/routeSearch": {}, "lib/stopDetours": {}, "contexts/KeyboardContext": { useKeyboard: () => keyboard } };
const WORK = { name: "Work, 2 Office Lane", coords: [172.63, -43.53] };
function store(trip) {
	globalThis.window = globalThis;
	const kept = {
		"brava-saved-places": JSON.stringify({ home: { name: "Home, 1 Some Street", coords: [172.5, -43.5] }, work: WORK }),
		"brava-frequent-places": JSON.stringify([{ name: "Cathedral Square", coords: [172.6302, -43.53], visits: 1, lastVisited: 1 }, { name: "Beach", coords: [172.75, -43.5], visits: 3, lastVisited: 1 }]),
		...(trip ? { "brava-active-trip": JSON.stringify({ savedAt: Date.now(), ...trip }) } : {}),
	};
	globalThis.localStorage = { getItem: key => kept[key] ?? null, setItem(key, value) { kept[key] = value; } };
}
const props = { position: [172.5, -43.5], token: "", isNavActive: false, onClose() {}, onCancelRouting() {}, onSelect: async () => {} };

test("Retry after a failed route asks for that route again, and the panel stays open until it works", async () => {
	store();
	const asked = [];
	let closed = 0;
	const panel = mount({ ...props, onClose: () => closed++, onSelect: async (coords, name) => { asked.push(name); if (asked.length < 3) throw new Error("Routing is unavailable. Try again."); } }, stubs);
	panel.row("Home").props.onClick();
	await settle();
	assert.equal(closed, 0);
	assert.ok(panel.text().includes("Routing is unavailable"));
	assert.ok(!panel.text().includes("No matches"));
	panel.button("Retry").props.onClick();
	await settle();
	panel.button("Retry").props.onClick();
	await settle();
	assert.deepEqual(asked, Array(3).fill("Home, 1 Some Street"));
	assert.equal(closed, 1);
});

test("Add a stop does not offer the place already being driven to, or a stop already on the trip", () => {
	const trip = { coords: WORK.coords, buildingCoords: WORK.coords, name: WORK.name, stops: [{ coords: [172.75, -43.5], name: "Beach" }] };
	store(trip);
	const adding = mount({ ...props, isNavActive: true }, stubs);
	assert.ok(adding.row("Home"));
	for (const place of ["Work", "Cathedral Square", "Beach"]) assert.equal(adding.row(place), undefined, place);
	const choosing = mount(props, stubs);
	for (const place of ["Home", "Work", "Cathedral Square", "Beach"]) assert.ok(choosing.row(place), place);
});

test("putting a route warning away tells the app which, with a button big enough to hit on the move", () => {
	const gone = [];
	const banner = mount({ alerts: [{ id: "incident:1", kind: "incident", severity: "warning", title: "Roadworks" }], onDismiss: id => gone.push(id) }, stubs, "RouteAlerts");
	const cross = banner.button("Dismiss route warnings");
	assert.ok(cross.props.sx.minWidth >= 76 && cross.props.sx.minHeight >= 76);
	cross.props.onClick();
	assert.deepEqual(gone, ["incident:1"]);
});
