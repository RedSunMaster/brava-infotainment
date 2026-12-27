// What happens when the screen crashes, which copy of the app may run, and the profile backup's file.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const src = join(dirname(fileURLToPath(import.meta.url)), "../src");
const handlers = {};
let dataFolder = "";
const electron = { app: { getPath: () => dataFolder }, ipcMain: { on: (key, run) => { handlers[key] = run; }, handle: (key, run) => { handlers[key] = run; } } };
function load(path) {
	const module = { exports: {} };
	const compiled = ts.transpileModule(fs.readFileSync(`${path}.ts`, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2021 } }).outputText;
	new Function("require", "module", "exports", compiled)(name => name === "electron" ? electron : name.startsWith(".") ? load(join(dirname(path), name)) : require(name), module, module.exports);
	return module.exports;
}
const { afterCrash, recentReloads } = load(join(src, "lib/screenRecovery"));
const { restartWay } = load(join(src, "screenRecoveryMain"));
const { lockIsStale } = load(join(src, "singleInstance"));

test("a crash reloads the screen, three in a minute restart the app, and that is only tried once", () => {
	const t = 1_000_000;
	assert.equal(afterCrash([t], null), "reload");
	assert.equal(afterCrash([t - 50_000, t], null), "reload");
	assert.equal(afterCrash([t - 50_000, t - 20_000, t], null), "restart");
	assert.equal(afterCrash([t - 70_000, t - 65_000, t - 20_000, t], null), "reload", "older ones no longer count");
	assert.equal(afterCrash([t - 2000, t - 1000, t], t - 60_000), "stop");
	assert.equal(afterCrash([t - 2000, t - 1000, t], t + 60_000), "stop", "even if the clock was put back since");
	assert.equal(afterCrash([t - 2000, t - 1000, t], t - 3_600_000), "restart");
});

test("a screen that keeps failing reloads itself three times, then waits for the button", () => {
	let raw = null, now = 1_000_000, times = 0;
	for (; times < 20; times++, now += 6000) {
		const recent = recentReloads(raw, now);
		if (!recent) break;
		raw = JSON.stringify([...recent, now]);
	}
	assert.equal(times, 3);
	assert.deepEqual(recentReloads(raw, now + 3_600_000), []);
	for (const bad of ["{", "null", "7", '["x"]']) assert.deepEqual(recentReloads(bad, now), []);
});

test("the app is only started again by whoever can do it", () => {
	const kiosk = "/bin/sh\0/home/brava/.local/bin/brava-kiosk-app\0";
	assert.equal(restartWay(kiosk, "0::/system.slice/brava-kiosk.service\n"), "exit", "the kiosk does it; two would start otherwise");
	assert.equal(restartWay("/usr/lib/systemd/systemd\0--user\0", "0::/user.slice/user@1000.service/app.slice/brava-app-1766.service\n"), null, "the service would take the new copy down with it");
	assert.equal(restartWay("/usr/bin/gnome-shell\0", "0::/user.slice/user@1000.service/app.slice/app-gnome-brava-12.scope\n"), "relaunch");
});

test("a lock left by a power cut is not mistaken for a running copy, and a running one is never taken over", () => {
	const running = { 10: "brava-infotainment", 20: "brava-infotainment", 30: "bash" };
	const stale = (holder, self = 10) => lockIsStale(holder, pid => running[pid] ?? null, self);
	assert.equal(stale("brava-nuc-20"), false);
	assert.equal(stale("old-name-20"), false);
	assert.equal(stale("old-name-99"), true);
	assert.equal(stale("old-name-30"), true, "its number now belongs to something else");
	assert.equal(stale("old-name-10"), true, "or to this copy");
	assert.equal(stale("nonsense"), true);
});

test("the profile backup is saved and read back, with the drivers there are trips for, latest first", async () => {
	dataFolder = fs.mkdtempSync(join(os.tmpdir(), "brava-backup-test-"));
	try {
		load(join(src, "profilesBackupMain")).registerProfilesBackupIpc();
		const read = () => { const event = {}; handlers["profiles:backup-read"](event); return event.returnValue; };
		assert.deepEqual(read(), { backup: null, driveIds: [] });
		fs.mkdirSync(join(dataFolder, "drives"));
		["old.json", "new.json", "new.open.json", "old.json.previous", "gone.json.damaged-5"].forEach((name, i) => { fs.writeFileSync(join(dataFolder, "drives", name), "{}"); fs.utimesSync(join(dataFolder, "drives", name), 1000 + i, 1000 + i); });
		assert.equal(await handlers["profiles:backup-save"]({}, '{"state":1}'), true);
		assert.deepEqual(read(), { backup: { state: 1 }, driveIds: ["new", "old"] });
		fs.writeFileSync(join(dataFolder, "profiles-backup.json"), "");
		assert.equal(read().backup, null);
	} finally { fs.rmSync(dataFolder, { recursive: true, force: true }); }
});
