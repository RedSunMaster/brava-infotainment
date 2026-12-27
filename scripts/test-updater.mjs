import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const text = file => readFileSync(join(root, file), "utf8").replaceAll("\r\n", "\n");

// ── The updater script and the kiosk wrapper, run for real ────────────────────
// Against a throwaway git remote, with npm, systemd and friends replaced by small stand-ins. On Windows this needs Git Bash (the plain
// "bash" there can be WSL's).
function findBash() {
	if (process.platform !== "win32") return "bash";
	const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout?.trim();
	return git ? resolve(git, "../../../bin/bash.exe") : "";
}
const bash = findBash();
const usable = !!bash && spawnSync(bash, ["-c", "[ -r /proc/uptime ] && command -v git mktemp sha256sum readlink >/dev/null"]).status === 0;
const posix = path => process.platform === "win32" ? path.replace(/^([A-Za-z]):/, (_all, drive) => `/${drive.toLowerCase()}`).replaceAll("\\", "/") : path;

// Stand-ins for the programs the script calls, loaded into its shell through BASH_ENV. Functions, not files, because starting a
// program is slow on Windows.
const STAND_INS = String.raw`
nice() { shift 2; "$@"; }
flock() { :; }
date() { printf '%(%s)T\n' -1; }
pkill() { echo pkill >>"$SCENE/log"; }
sleep() { command sleep 0.2; }
alive() { local pid; read -r pid 2>/dev/null <"$SCENE/$1" && kill -0 "$pid" 2>/dev/null && echo "$pid"; }
pgrep() { case "$1" in -f) alive kiosk.pid ;; *) alive app.pid ;; esac; }
systemctl() { [ -e "$SCENE/kiosk.pid" ] || kill "$(alive app.pid)" 2>/dev/null; return 0; }
systemd-run() { echo systemd-run >>"$SCENE/log"; local last; for last; do :; done; "$last" >/dev/null 2>&1 </dev/null 9>&- & }
sync() { set -- "$SCENE"/repo/out/builds/*; echo "sync live=$(readlink "$SCENE/repo/out/brava-infotainment-linux-x64") builds=$*" >>"$SCENE/log"; }
# The one-step swap, which only Linux has.
python3() { [ -e "$SCENE/no-exchange" ] && return 1; SWAPPING=1; mv -T "$2" "$2.swap" && mv -T "$3" "$2" && mv -T "$2.swap" "$3"; unset SWAPPING; }
npm() {
	echo "npm $1" >>"$SCENE/log"
	if [ "$1" = ci ]; then rm -rf ./node_modules; mkdir node_modules; [ ! -e "$SCENE/fail-ci" ]; return; fi
	local kind out=out; [ -v ELECTRON_FORGE_OUT_DIR ] && out="$ELECTRON_FORGE_OUT_DIR"
	local app="$out/brava-infotainment-linux-x64"
	read -r kind <kind
	rm -rf "$app"; mkdir -p "$app/resources"; : >"$app/resources/app.asar"
	[ -e "$SCENE/fail-build" ] && return 1
	[ "$kind" = empty ] || echo "app $kind" >"$app/resources/app.asar"
	cp "$SCENE/app-$kind" "$app/brava-infotainment"
}
`;
// The app: writes down that it was started, and then does what its kind does. Its program only passes on to this file, as Windows will
// not rename a folder a program is running from.
const PROGRAM = kind => String.raw`#!/bin/bash
exec bash "$SCENE/app-${kind}.sh" "$(readlink -f "$0")"
`;
const APP = kind => String.raw`here="$(dirname "$1")"
trap 'exit 0' TERM
echo $$ >"$SCENE/app.pid"
echo ${kind} >>"$SCENE/started"
${kind === "crash" ? "exit 1" : ""}
${kind === "good" ? '[ -e "$here/BUILT_COMMIT" ] && : >"$here/STARTED_OK"' : ""}
# Not for ever, in case the test itself is stopped.
while [ ! -e "$SCENE/over" ] && [ "$SECONDS" -lt 300 ]; do command sleep 0.3; done
`;
// Run before every line of the script: what the car would find if the power went off there. An app at the path everything starts it by,
// or, where the one-step swap is missing, a kiosk wrapper that knows about out/previous and a build there.
const EVERY_LINE = String.raw`
power_cut() {
	local out="$BRAVA_REPO/out" line
	[ -v SWAPPING ] && return
	LINES_SEEN=$((LINES_SEEN + 1))
	[ -x "$out/brava-infotainment-linux-x64/brava-infotainment" ] && [ -s "$out/brava-infotainment-linux-x64/resources/app.asar" ] && return
	if [ -e "$SCENE/no-exchange" ] && [ -x "$out/previous/brava-infotainment" ] && [ -s "$out/previous/resources/app.asar" ]; then
		while read -r line; do case "$line" in *out/previous*) return ;; esac; done <"$HOME/.local/bin/brava-kiosk-app"
	fi
	echo "$1: $2" >>"$SCENE/not-bootable"
}
LINES_SEEN=0
set -T
trap 'power_cut "$LINENO" "$BASH_COMMAND"; [ -n "$CUT_AT" ] && [ "$BASHPID" = "$$" ] && case "$BASH_COMMAND" in "$CUT_AT"*) kill -9 $$ ;; esac' DEBUG
trap 'echo "$LINES_SEEN" >"$SCENE/lines-seen"' EXIT
`;

const scenes = [];
after(() => {
	for (const scene of scenes) {
		writeFileSync(join(scene.dir, "over"), "");
		spawnSync(bash, ["-c", 'for file in kiosk.pid app.pid; do read -r pid 2>/dev/null <"$file" && kill -9 "$pid"; done 2>/dev/null; :'], { cwd: scene.dir });
	}
	for (const scene of scenes) rmSync(scene.dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

/**
 * A car: a checkout with an app installed by the updater as it was before builds had their own folders, and a remote with one newer
 * commit, `next`. Made once and then copied.
 */
let base;
async function makeScene() {
	const dir = mkdtempSync(join(tmpdir(), "brava-updater-test-"));
	const at = posix(dir);
	const env = {
		...process.env, SCENE: at, HOME: `${at}/home`, XDG_STATE_HOME: `${at}/state`, XDG_RUNTIME_DIR: `${at}/run`, BRAVA_OUT: `${at}/repo/out`,
		BASH_ENV: `${at}/stand-ins.sh`, BRAVA_START_WAIT: "300", BRAVA_TRIAL_S: "8", MSYS: "winsymlinks:sys",
		GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: `${at}/gitconfig`, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
	};
	for (const name of ["BRAVA_REPO", "BRAVA_UPDATE_COPY", "BRAVA_BRANCH"]) delete env[name];
	const run = (command, extra = {}) => new Promise(done => {
		const child = spawn(bash, ["-c", command], { cwd: dir, env: { ...env, ...extra }, stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { out += data; });
		// Not "close": an app left running can hold the pipes open.
		child.on("exit", code => setTimeout(() => done({ code, out: out.trim() }), 50));
	});
	const scene = {
		dir, run,
		flag: name => writeFileSync(join(dir, name), ""),
		unflag: name => rmSync(join(dir, name), { force: true }),
		read: name => { try { return readFileSync(join(dir, name), "utf8"); } catch { return ""; } },
		/** Pushes a commit whose app is of this kind: "good", "crash", "hang" or "empty". */
		push: async (kind, more = ":") => (await run(`cd author && echo ${kind} >kind && ${more} && echo $RANDOM$RANDOM >changed && git add -A && git commit -qm "${kind} build" && git push -q origin master && git rev-parse HEAD`)).out,
		update: (args = "", extra) => run(`bash repo/deploy/updater/update.sh ${args}`, extra),
		/** Runs it with the car's state looked at before every line; with cutAt, killed at the first line that starts with that. */
		watched: async (cutAt = "") => {
			writeFileSync(join(dir, "watched.sh"), EVERY_LINE + text("deploy/updater/update.sh").replace(/\ntrap .* EXIT\n/, "\n"));
			const result = await run("bash watched.sh", { BRAVA_REPO: `${at}/repo`, BRAVA_UPDATE_COPY: "watched.sh", CUT_AT: cutAt });
			assert.equal(scene.read("not-bootable"), "", "a power cut here would leave nothing to start");
			return result;
		},
		/** What the path the car starts the app by would run: its commit, or for the first one its contents. */
		live: async () => (await run("d=repo/out/brava-infotainment-linux-x64; [ -x $d/brava-infotainment ] && [ -s $d/resources/app.asar ] && { cat $d/BUILT_COMMIT 2>/dev/null || cat $d/resources/app.asar; }")).out,
		startKiosk: () => run('(PATH="$SCENE/bin:$PATH" sh home/.local/bin/brava-kiosk-app >kiosk.log 2>&1 </dev/null & pid=$!; echo $pid >kiosk.pid; cd /; (/usr/bin/sleep 300; kill -9 $pid) >/dev/null 2>&1 &)'),
		waitFor: async what => { for (let i = 0; i < 300; i++) { if (what()) return; await new Promise(next => setTimeout(next, 200)); } assert.fail(`waited too long: ${what} ${scene.read("started")} ${scene.read("kiosk.log")}`); },
	};
	scenes.push(scene);
	if (base) { cpSync(base.dir, dir, { recursive: true }); scene.first = base.first; scene.next = base.next; return scene; }
	for (const folder of ["bin", "home/.local/bin", "run", "state/brava-update", "author/deploy/updater", "author/deploy/kiosk"]) mkdirSync(join(dir, folder), { recursive: true });
	writeFileSync(join(dir, "gitconfig"), "[init]\n\tdefaultBranch = master\n[core]\n\tautocrlf = false\n");
	writeFileSync(join(dir, "stand-ins.sh"), STAND_INS);
	for (const kind of ["good", "crash", "hang", "empty"]) { writeFileSync(join(dir, `app-${kind}`), PROGRAM(kind), { mode: 0o755 }); writeFileSync(join(dir, `app-${kind}.sh`), APP(kind)); }
	writeFileSync(join(dir, "bin/sync"), "#!/bin/sh\n", { mode: 0o755 });
	for (const file of ["deploy/updater/update.sh", "deploy/kiosk/brava-kiosk-app"]) writeFileSync(join(dir, "author", file), text(file));
	writeFileSync(join(dir, "author/package-lock.json"), "1");
	writeFileSync(join(dir, "author/.gitignore"), "node_modules/\nout/\n");
	writeFileSync(join(dir, "home/.local/bin/brava-kiosk-app"), "#!/bin/sh\n# an old wrapper\n");
	const made = await run('git init -q --bare remote.git && cd author && git init -q && echo good >kind && git add -A && git commit -qm first && git remote add origin ../remote.git && git push -q origin master && cd .. && git clone -q remote.git repo && cd repo && git remote set-url origin ../remote.git && npm ci && npm run package && echo "2026-12-01 10:00:00 now running $(git rev-parse --short HEAD)" >../state/brava-update/update.log');
	assert.equal(made.code, 0, made.out);
	scene.unflag("log");
	scene.first = (await run("git -C author rev-parse HEAD")).out;
	scene.next = await scene.push("good");
	return scene;
}

// Each of these starts a few hundred programs: seconds on a quiet computer, minutes on a busy Windows one. The most telling come first,
// and none is begun after 45 s unless BRAVA_ALL_TESTS is set.
const scenario = (name, run) => test(name, context => performance.now() > 45_000 && !process.env.BRAVA_ALL_TESTS ? context.skip("this computer is too busy; set BRAVA_ALL_TESTS=1 to run it anyway") : run());

describe("update.sh and the kiosk wrapper", { skip: usable ? false : "needs bash with /proc", concurrency: 3 }, () => {
	before(async () => { base = await makeScene(); });

	scenario("installs beside the running build, flushed before the switch, and keeps the build before it", async () => {
		const scene = await makeScene();
		const { next } = scene;
		// No signal: that is not "up to date", and nothing is touched.
		await scene.run("mv remote.git away.git");
		const offline = await scene.update("--check");
		assert.notEqual(offline.code, 0);
		assert.equal(offline.out, "");
		assert.notEqual((await scene.update()).code, 0);
		await scene.run("mv away.git remote.git");
		// Left by a power cut while git was busy.
		await scene.run("touch -d '1 hour ago' repo/.git/index.lock repo/.git/refs/remotes/origin/master.lock");
		assert.match((await scene.update("--check")).out, new RegExp(`^[0-9a-f]{7} ${next.slice(0, 7)} good build$`));

		const result = await scene.watched();
		assert.equal(result.code, 0, result.out);
		assert.ok(Number(scene.read("lines-seen")) > 60, "looked at every line");
		assert.match(result.out, new RegExp(`now running ${next.slice(0, 7)}`));
		assert.equal(await scene.live(), next);
		assert.equal((await scene.run("cat repo/out/previous/resources/app.asar; [ -e repo/out/previous/BUILT_COMMIT ] && echo stamped")).out, "app good\nstamped", "the build the car had is out/previous, and says what it was made from");
		const log = scene.read("log").split("\n");
		const switched = log.findIndex(line => line.startsWith(`sync live=builds/${next.slice(0, 7)}`));
		assert.ok(switched > 0, "flushed after the switch");
		assert.ok(log.slice(0, switched).some(line => line.startsWith("sync") && line.includes(`builds/${next.slice(0, 7)}-`)), "the new build was flushed before it was switched to");
		assert.equal((await scene.run("cmp home/.local/bin/brava-kiosk-app repo/deploy/kiosk/brava-kiosk-app")).code, 0, "the installed kiosk wrapper was brought up to date");
		assert.equal((await scene.update("--check")).out, "");

		// A second one, and the car is driven off meanwhile: the running app is left alone. Two builds are kept, no more.
		const last = await scene.push("good");
		scene.unflag("log"); scene.flag("run/brava-update-hold");
		assert.equal((await scene.watched()).code, 0);
		assert.equal(await scene.live(), last);
		assert.equal((await scene.run("cat repo/out/previous/BUILT_COMMIT; ls repo/out/builds | wc -l | tr -d ' '")).out, `${next}\n2`);
		assert.doesNotMatch(scene.read("log"), /npm ci/, "nothing is downloaded again when the lock file is the same");
		assert.equal(scene.read("started"), "good\n");
		// The driver then asks for the restart, somewhere without signal.
		await scene.run("mv remote.git away.git");
		const restarted = await scene.update("--restart");
		assert.equal(restarted.code, 0, restarted.out);
		assert.match(restarted.out, new RegExp(`now running ${last.slice(0, 7)}`));
		assert.equal(scene.read("started"), "good\ngood\n");
		assert.equal(await scene.live(), last);
	});

	scenario("in the kiosk the wrapper restarts the app, once, and by itself leaves builds that hang or crash", async () => {
		const scene = await makeScene();
		await scene.run("cp repo/deploy/kiosk/brava-kiosk-app home/.local/bin/brava-kiosk-app");
		await scene.startKiosk();
		await scene.waitFor(() => scene.read("app.pid"));
		const result = await scene.update();
		assert.equal(result.code, 0, result.out);
		assert.equal(await scene.live(), scene.next);
		assert.equal(scene.read("started"), "good\ngood\n", "started again exactly once");
		assert.doesNotMatch(scene.read("log"), /systemd-run|pkill/);
		for (const kind of ["hang", "crash"]) {
			// As the updater leaves things if the ignition goes off just after the switch.
			await scene.run(`cd repo/out && cp -r "$(readlink brava-infotainment-linux-x64)" builds/${kind} && rm builds/${kind}/STARTED_OK && cp "$SCENE/app-${kind}" builds/${kind}/brava-infotainment && ln -s "$(readlink brava-infotainment-linux-x64)" p && mv -fT p previous && ln -s builds/${kind} l && mv -fT l brava-infotainment-linux-x64 && kill "$(cat "$SCENE/app.pid")"`);
			await scene.waitFor(() => (kind === "hang" ? /hang\ngood\n$/ : /good\n(crash\n){3}good\n$/).test(scene.read("started")));
			assert.equal((await scene.run("readlink repo/out/brava-infotainment-linux-x64")).out, (await scene.run("readlink repo/out/previous")).out);
			assert.equal(await scene.live(), scene.next);
			assert.equal(scene.read("state/brava-update/failed").trim(), scene.next);
		}
	});

	scenario("an update cut off while building, and then one that does not build, are offered again", async () => {
		const scene = await makeScene();
		await scene.watched("ELECTRON_FORGE_OUT_DIR=");
		assert.equal(await scene.live(), "app good");
		assert.match((await scene.update("--check")).out, /good build/);
		scene.flag("fail-build");
		assert.notEqual((await scene.watched()).code, 0);
		assert.equal(await scene.live(), "app good");
		assert.match((await scene.update("--check")).out, /good build/);
		scene.unflag("fail-build");
		const again = await scene.watched();
		assert.equal(again.code, 0, again.out);
		assert.equal(await scene.live(), scene.next);
	});

	scenario("a build that does not start is taken back, and offered again", async () => {
		const scene = await makeScene();
		const bad = await scene.push("crash");
		const result = await scene.update("", { BRAVA_START_WAIT: "10" });
		assert.notEqual(result.code, 0);
		assert.match(result.out, /went back/);
		assert.equal(await scene.live(), scene.first);
		assert.equal(scene.read("state/brava-update/failed").trim(), bad);
		await scene.waitFor(() => /crash\ngood\n$/.test(scene.read("started")));
		assert.match((await scene.update("--check")).out, /crash build/);
	});

	scenario("a failed install or an empty app leaves the running one alone, and a later try works", async () => {
		const scene = await makeScene();
		scene.flag("no-exchange");
		// The dependencies change in the commit that fails and not in the one after it.
		await scene.push("good", "echo 2 >package-lock.json");
		scene.flag("fail-ci");
		assert.notEqual((await scene.watched()).code, 0);
		assert.equal(await scene.live(), "app good");
		assert.match((await scene.update("--check")).out, /good build/);
		assert.match(scene.read("state/brava-update/failed"), /^[0-9a-f]{40}/);
		await scene.push("empty");
		scene.unflag("fail-ci"); scene.unflag("log");
		assert.notEqual((await scene.watched()).code, 0);
		assert.match(scene.read("log"), /npm ci/, "the half-finished install is done again");
		assert.equal(await scene.live(), "app good", "a build with an empty app.asar is not used");
		const good = await scene.push("good");
		assert.equal((await scene.watched()).code, 0);
		assert.equal(await scene.live(), good);
		assert.equal(scene.read("state/brava-update/failed"), "");
	});

	scenario("an update cut off just before the switch is offered again", async () => {
		const scene = await makeScene();
		await scene.watched('point "$LIVE"');
		assert.match(scene.read("log"), /sync live=builds\/original/, "it got as far as the switch");
		assert.equal(await scene.live(), scene.first);
		assert.match((await scene.update("--check")).out, /good build/);
	});
});

test("Electron Forge still takes its output folder from ELECTRON_FORGE_OUT_DIR", () => {
	const dir = mkdtempSync(join(tmpdir(), "brava-forge-test-"));
	try {
		writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
		writeFileSync(join(dir, "forge.config.js"), "module.exports = { packagerConfig: {} };");
		const script = "const load = name => require('@electron-forge/core/dist/util/' + name).default; load('forge-config')(process.argv[1]).then(config => console.log(load('out-dir')(process.argv[1], config)))";
		const out = execFileSync(process.execPath, ["-e", script, dir], { cwd: root, encoding: "utf8", env: { ...process.env, ELECTRON_FORGE_OUT_DIR: join(dir, "elsewhere") } });
		assert.equal(out.trim(), join(dir, "elsewhere"));
	} finally { rmSync(dir, { recursive: true, force: true }); }
});

// ── The app's side ────────────────────────────────────────────────────────────
const main = ts.transpileModule(text("src/updaterMain.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, esModuleInterop: true } }).outputText;
const flat = path => String(path).replaceAll("\\", "/");

/** Starts updaterMain.ts as on the car, with its files, clock and programs in the test's hands. */
function startApp({ files = {}, moving = false, build = "/car/out/builds/abc" } = {}) {
	const box = { files: { "/car/.git": "", "/car/deploy/updater/update.sh": "#!/bin/bash", ...files }, moving, calls: [], sent: [], on: {}, timeouts: [], intervals: [], check: () => [null, ""], unit: "active" };
	const fakes = {
		electron: { app: { isPackaged: true }, ipcMain: { handle: (name, run) => { box.on[name] = run; }, on: (name, run) => { box.on[name] = run; } } },
		child_process: {
			execFile: (command, args, options, done) => { box.calls.push([command, ...args].map(flat)); if (command === "systemctl") (done ?? options)(null, box.unit); else done(...box.check()); },
			spawn: (command, args) => { box.calls.push([command, ...args].map(flat)); return { unref() {} }; },
		},
		fs: {
			existsSync: path => flat(path) in box.files,
			readFileSync: path => { if (!(flat(path) in box.files)) throw new Error("ENOENT"); return box.files[flat(path)]; },
			rmSync: path => { delete box.files[flat(path)]; },
			writeFileSync: (path, data) => { box.files[flat(path)] = data; },
		},
		os: { homedir: () => "/home/brava" },
		path: { join, dirname, basename },
		"./durableFile": { writeDurable: async (path, data) => { box.files[flat(path)] = data; } },
		"./gpsMain": { carIsMoving: () => box.moving },
	};
	const module = { exports: {} };
	new Function("require", "module", "exports", "process", "setTimeout", "setInterval", "clearInterval", main)(
		name => fakes[name], module, module.exports, { platform: "linux", env: { XDG_RUNTIME_DIR: "/run" }, execPath: `${build}/brava-infotainment` },
		(run, ms) => { box.timeouts.push({ run, ms }); }, run => { box.intervals.push(run); return run; }, run => { box.intervals = box.intervals.filter(other => other !== run); });
	module.exports.startUpdater(() => ({ webContents: { send: (_name, state) => box.sent.push(state), isCrashed: () => !!box.crashed } }));
	box.phase = () => box.on["update:state"]().phase;
	return box;
}
const LIVE = "/car/out/brava-infotainment-linux-x64/BUILT_COMMIT";

const started = app => app.calls.filter(([command]) => command === "systemd-run").map(call => call.slice(call.indexOf("/bin/bash") + 1));

test("an update can be started while driving, and does not restart the app by itself", async () => {
	const app = startApp({ moving: true, files: { [LIVE]: "old" } });
	app.check = () => [null, "aaaaaaa bbbbbbb New things\n"];
	assert.equal(await app.on["update:check"](), "available");
	app.on["update:apply"]({}, true);
	assert.equal(app.phase(), "updating");
	assert.deepEqual(started(app), [["/car/deploy/updater/update.sh"]]);
	assert.ok("/run/brava-update-hold" in app.files, "held from the start, not only from the first look at the speed");
	assert.equal(app.on["update:state"]().waits, true, "so nobody is told to sit and wait for a restart");
	const watch = app.intervals.at(-1);
	watch(); watch();
	assert.equal(app.calls.filter(call => call.includes("CPUQuota=200%")).length, 1, "part of the computer is kept for the map");
	app.files[LIVE] = "new"; app.unit = "inactive";
	watch();
	assert.equal(app.phase(), "ready");

	// The driver asks for the restart, still driving.
	app.unit = "active";
	app.on["update:apply"]({}, true);
	assert.equal(app.phase(), "updating");
	assert.deepEqual(started(app).at(-1), ["/car/deploy/updater/update.sh", "--restart"]);
	app.intervals.at(-1)();
	assert.ok(!("/run/brava-update-hold" in app.files));
	// The restart did not happen: it can be asked for again.
	app.unit = "failed";
	app.intervals.at(-1)();
	assert.equal(app.phase(), "ready");
});

test("no signal keeps a waiting update on screen, and a commit that failed stays marked", async () => {
	const app = startApp();
	app.check = () => [null, "aaaaaaa bbbbbbb New things\n"];
	await app.on["update:check"]();
	app.check = () => [new Error("exit 2"), ""];
	assert.equal(await app.on["update:check"](), "failed");
	assert.equal(app.phase(), "available");
	app.files["/home/brava/.local/state/brava-update/failed"] = "bbbbbbb1234\n";
	app.check = () => [null, "aaaaaaa bbbbbbb New things\n"];
	await app.on["update:check"]();
	assert.equal(app.phase(), "failed");
	assert.equal(app.sent.at(-1).subject, "New things");
});

test("driving off during an update leaves the restart to the driver", async () => {
	const app = startApp({ files: { [LIVE]: "old" } });
	app.on["update:apply"]({}, false);
	const watch = app.intervals.at(-1);
	watch();
	assert.ok(!("/run/brava-update-hold" in app.files));
	app.moving = true;
	watch();
	assert.ok("/run/brava-update-hold" in app.files);
	app.files[LIVE] = "new"; app.unit = "inactive";
	watch();
	assert.equal(app.phase(), "ready");
	assert.ok(!("/run/brava-update-hold" in app.files));
	assert.equal(await app.on["update:check"](), "up-to-date");
	assert.equal(app.phase(), "ready");
});

test("an app in the folder older updaters built into restarts by itself, as that folder is moved from under it", () => {
	const app = startApp({ moving: true, build: "/car/out/brava-infotainment-linux-x64" });
	assert.equal(app.on["update:state"]().waits, false, "the bar can say so beforehand");
	app.on["update:apply"]({}, true);
	app.intervals.at(-1)();
	assert.ok(!("/run/brava-update-hold" in app.files));
	assert.equal(app.on["update:state"]().waits, false);
	// The new build is now at the path this app was started by. Only the new one can say that it works.
	app.files[LIVE] = "new";
	app.on["update:state"]();
	assert.ok(!app.timeouts.some(({ ms }) => ms === 10_000));
});

test("an update that ends with the same build installed has failed", () => {
	const app = startApp({ files: { [LIVE]: "old" } });
	app.on["update:apply"]();
	app.unit = "failed";
	app.intervals.at(-1)();
	assert.equal(app.phase(), "failed");
});

test("a new build is confirmed only once its screen has stayed up", async () => {
	const build = "/car/out/builds/abc";
	const app = startApp({ files: { [`${build}/BUILT_COMMIT`]: "abc" } });
	const later = () => app.timeouts.filter(({ ms }) => ms === 10_000).at(-1).run();
	assert.ok(!app.timeouts.some(({ ms }) => ms === 10_000), "not before the window has asked for anything");
	app.on["update:state"]();
	app.crashed = true;
	later();
	assert.ok(!(`${build}/STARTED_OK` in app.files), "the page has crashed");
	app.crashed = false;
	app.on["update:state"]();
	app.on["screen:fault"]();
	later();
	assert.ok(!(`${build}/STARTED_OK` in app.files), "the app could not be drawn");
	app.on["update:state"]();
	later();
	assert.ok(`${build}/STARTED_OK` in app.files);
});

test("uses the script kept with the build when a power cut emptied the checkout's", async () => {
	const app = startApp({ files: { "/car/deploy/updater/update.sh": "", "/car/out/builds/abc/update.sh": "#!/bin/bash" } });
	await app.on["update:check"]();
	assert.deepEqual(app.calls.at(-1), ["/bin/bash", "/car/out/builds/abc/update.sh", "--check"]);
});

test("the main process knows from the last speed whether the car is moving", () => {
	let now = 0;
	const module = { exports: {} };
	const js = ts.transpileModule(text("src/gpsMain.ts") + "\nexport { handleMessage };", { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText;
	new Function("require", "module", "exports", "performance", js)(name => name === "electron" ? { app: { on() {} }, ipcMain: {} } : { rememberFix() {} }, module, module.exports, { now: () => now });
	const tpv = more => module.exports.handleMessage({ class: "TPV", mode: 3, ...more }, { webContents: { send() {} } }, {});
	assert.equal(module.exports.carIsMoving(), false);
	tpv({ speed: 14 });
	assert.equal(module.exports.carIsMoving(), true);
	now = 30_000; tpv({ mode: 1 });
	assert.equal(module.exports.carIsMoving(), true, "a tunnel is not a stop");
	now = 61_000;
	assert.equal(module.exports.carIsMoving(), false);
	tpv({ speed: 14 }); tpv({ speed: 0.1 });
	assert.equal(module.exports.carIsMoving(), false);
});

test("snow showers are shown as snow, not a storm", () => {
	const source = text("src/components/ClockWeatherChip.tsx").match(/function wmoLabel[\s\S]*?\n}/)[0];
	const label = new Function(`${ts.transpileModule(source, {}).outputText}; return wmoLabel;`)();
	assert.deepEqual([75, 81, 85, 86, 95, 99].map(label), ["Snow", "Showers", "Snow", "Snow", "Storm", "Storm"]);
});
