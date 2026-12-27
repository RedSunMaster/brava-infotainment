import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const loaded = new Map();
function load(relative) {
	const path = resolve(root, relative);
	if (loaded.has(path)) return loaded.get(path).exports;
	const compiled = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
	const module = { exports: {} };
	loaded.set(path, module);
	const localRequire = name => {
		if (!name.startsWith(".")) return require(name);
		const target = resolve(dirname(path), name);
		return load([target, target + ".ts", target + ".tsx"].find(existsSync));
	};
	new Function("require", "module", "exports", compiled)(localRequire, module, module.exports);
	return module.exports;
}
const { ThemeProvider, createTheme } = require("@mui/material/styles");
const theme = createTheme({ palette: { mode: "dark" } });
const render = (component, props) => renderToStaticMarkup(React.createElement(ThemeProvider, { theme }, React.createElement(component, props)));
const { getManeuverIcon } = load("src/lib/maneuverIcon.ts");
const { withRoundaboutExits } = load("src/lib/roundabouts.ts");
const icon = maneuver => renderToStaticMarkup(React.createElement(getManeuverIcon(maneuver)));

/** Where the point of a roundabout's arrow is, from the middle of the ring. */
function arrow(maneuver) {
	const tip = /<path d="M([\d.]+) ([\d.]+)L[^"]*Z"/.exec(icon(maneuver));
	return tip && [Number(tip[1]) - 12, Number(tip[2]) - 11.5];
}

test("a roundabout's arrow points the way the car leaves it, whatever the street is called and however it enters", () => {
	const roundabout = (exitDegrees, street) => ({ type: "roundabout", modifier: "slight left", exitDegrees, instruction: `At the roundabout, take the 2nd exit onto ${street}.` });
	for (const street of ["Main Road", "New Brighton Road", "Leftwich Street"]) {
		const [x, y] = arrow(roundabout(180, street));
		assert.ok(Math.abs(x) < 0.1 && y < -5, `straight on onto ${street}: ${x}, ${y}`);
	}
	assert.ok(arrow(roundabout(90, "Main Road"))[0] < -5, "the first exit is to the left");
	assert.ok(arrow(roundabout(270, "Main Road"))[0] > 5, "three quarters of the way round is to the right");
	const back = arrow(roundabout(355, "Main Road"));
	assert.ok(back[0] > 3 && back[1] > 3, "back the way it came: nearly all the way round");
	assert.equal(arrow(roundabout(undefined, "New Brighton Road")), null, "no angle, no arrow");
	assert.ok(arrow({ type: "roundabout turn", modifier: "right", instruction: "At the roundabout, turn right." })[0] > 5);
});

test("no arrow is read from the street name, for any kind of turn", () => {
	const same = (type, modifier) => {
		const plain = icon({ type, modifier, instruction: "Go onto Main Road." });
		for (const street of ["New Brighton Road", "Leftwich Street", "Grampian Street", "Fork Road", "Merger Lane", "Exit Road", "Roundabout Lane"]) assert.equal(icon({ type, modifier, instruction: `Go onto ${street}.` }), plain, `${type} ${modifier} onto ${street}`);
		return plain;
	};
	for (const type of ["turn", "end of road", "new name", "continue"]) for (const modifier of ["left", "straight", "slight right"]) same(type, modifier);
	for (const type of ["fork", "on ramp", "off ramp"]) assert.equal(new Set([same(type, "slight left"), same(type, "slight right"), same(type, "straight")]).size, 3);
	for (const type of [8, 9, 10, 15, 16, 18, 21, 23, 24, 25]) same(type);
	assert.equal(same("arrive", "right"), same(5), "arriving is a flag, whichever side the place is on");
});

test("an offline route works out the exit from the route line", () => {
	const EAST_M = 111195 * Math.cos(43 * Math.PI / 180);
	const place = ([east, north]) => [172 + east / EAST_M, -43 + north / 111195];
	// In from the south, clockwise round a ring of 15 m, out after `turn` degrees.
	const drive = turn => {
		const ring = Array.from({ length: turn / 10 + 1 }, (_, i) => [-15 * Math.sin(i * 10 * Math.PI / 180), -15 * Math.cos(i * 10 * Math.PI / 180)]);
		const [x, y] = [-Math.sin(turn * Math.PI / 180), -Math.cos(turn * Math.PI / 180)];
		const coords = [[0, -300], ...ring, [x * 300, y * 300]].map(place);
		const at = (type, begin_shape_index) => ({ type, begin_shape_index, instruction: "", length: 0.1, time: 10 });
		return withRoundaboutExits({ coords, maneuvers: [at(1, 0), at(26, 1), at(27, ring.length), at(4, coords.length - 1)] }).maneuvers.map(step => step.exitDegrees);
	};
	for (const turn of [90, 180, 270]) {
		const [start, enter, leave, end] = drive(turn);
		assert.ok(Math.abs(enter - turn) < 2, `${enter} for ${turn}`);
		assert.equal(leave, enter);
		assert.deepEqual([start, end], [undefined, undefined]);
	}
	assert.ok(drive(360)[1] > 330, "back the way it came");
});

const Card = load("src/components/NavigationCard.tsx").default;
const lane = (valid, indication) => ({ valid, indications: [indication] });
const maneuver = (over = {}) => ({ instruction: "Turn left onto Millstream Drive.", length: 2, time: 60, type: "turn", modifier: "left", begin_shape_index: 1, ...over });
const card = (maneuvers, distanceToNextM = 245) => render(Card, { maneuvers: [maneuver(), ...maneuvers], currentStep: 0, distanceToNextM, isDriving: true });

test("the turn card is the same height with and without lanes, a long name or a second turn", () => {
	// Everything beside the arrow is in two rows of a fixed height.
	const heights = html => {
		const css = Object.fromEntries([...html.matchAll(/\.(css-[\w-]+)\{([^}]*)\}/g)].map(([, name, rules]) => [name, rules]));
		return [...html.replace(/<style[^>]*>.*?<\/style>/g, "").matchAll(/class="[^"]*?(css-[\w-]+)[^"]*"/g)].map(([, name]) => css[name] ?? "").filter(rules => /display:flex/.test(rules) && /(^|;)height:(66|92)px/.test(rules)).map(rules => /(?:^|;)height:(\d+)px/.exec(rules)[1]);
	};
	const plain = card([maneuver()]);
	const full = card([maneuver({ length: 0.05, instruction: "Turn left onto Christchurch Southern Motorway and Main South Road.", lanes: [lane(true, "left"), lane(false, "straight")] }), maneuver({ modifier: "right", instruction: "Turn right onto A Street." })]);
	assert.deepEqual(heights(plain), ["66", "92"]);
	assert.deepEqual(heights(full), ["66", "92"]);
	assert.ok(full.includes('aria-label="Lanes:'));
	const pictured = render(Card, { maneuvers: [maneuver({ junctions: [{ distance: 400, url: "https://example.com/j.png" }] }), maneuver()], currentStep: 0, distanceToNextM: 245, isDriving: true });
	assert.match(pictured, /<img[^>]*j\.png/);
	const image = /class="[^"]*?(css-[\w-]+)[^"]*"/.exec(/<img[^>]*>/.exec(pictured)[0])[1];
	assert.match(new RegExp(`\\.${image}\\{([^}]*)\\}`).exec(pictured)[1], /position:absolute/, "the picture does not push the buttons down");
});

test("a turn straight after the next one is shown with it, one further on or not worth saying is not", () => {
	const right = maneuver({ modifier: "right", instruction: "Turn right onto A Street." });
	const near = card([maneuver({ length: 0.12 }), right]);
	assert.ok(near.includes('aria-label="Then: Turn right onto A Street."') && near.includes(">Then<"));
	assert.ok(!card([maneuver({ length: 0.6 }), right]).includes(">Then<"));
	assert.ok(!card([maneuver({ length: 0.12 }), maneuver({ type: "new name", modifier: "straight" })]).includes(">Then<"));
	assert.ok(!card([maneuver({ length: 0.02, type: 26 }), maneuver({ type: 27 })]).includes(">Then<"), "leaving a roundabout is part of it");
	assert.ok(!card([maneuver({ length: 0 })]).includes(">Then<"), "nothing follows");
});

test("route choices: the extra time adds up with the times shown, and the arrival time is written as everywhere else", () => {
	const Preview = load("src/components/ConfirmNavDialog.tsx").default;
	const choice = (seconds, km) => ({ seconds, km, duration: `${Math.round(seconds / 60)} min`, distance: `${km} km` });
	// 18.6 and 21.5 minutes: 2.9 apart, but shown as 19 and 22... and 19.4 and 21.6: 2.2 apart, shown as 19 and 22.
	for (const [fast, slow] of [[18.6, 21.5], [19.4, 21.6]]) {
		const html = render(Preview, { position: [172, -43], placeName: "Work", duration: "", distance: "", onConfirm() {}, onCancel() {}, choices: [choice(fast * 60, 12), choice(slow * 60, 10)], selected: 0, etaSeconds: 600 });
		assert.ok(html.includes("19 min") && html.includes("22 min") && html.includes("+3 min"), html.match(/\+\d+ min/)?.[0]);
		assert.match(html, /Arrive \d+:\d\d [ap]m/);
	}
});
