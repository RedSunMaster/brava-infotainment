/**
 * Offline maps, set up by the car itself from Settings with no administrator password (see src/lib/offlineMaps.ts for what is
 * downloaded). Everything lives in `<userData>/offline-maps`:
 *
 *   routing/  Valhalla's routing tiles for New Zealand, built here from the OpenStreetMap download (about 4 minutes on the car)
 *   map/      the New Zealand part of the Protomaps world map, as one .pmtiles file
 *   search/   Photon (a Java program) and its New Zealand search index
 *   venv/     a private Python environment with pyvalhalla (Valhalla's programs), on the downloader's private Python
 *   bin/      the pmtiles tool; java/ a Java runtime, only if the computer has no Java 21 or newer
 *
 * Each part is built beside the one in use and swapped in at the end, so an update that fails or is cancelled leaves the old data
 * working. The routing server runs whenever its data is there; the search server (about 440 MB of memory) starts only when an
 * offline search needs it and stops again after a while unused.
 */
import { app, ipcMain, protocol } from "electron";
import { spawn, type ChildProcess } from "child_process";
import { createReadStream, createWriteStream, existsSync } from "fs";
import { mkdir, open, readdir, readFile, rename, rm, stat, statfs, writeFile, type FileHandle } from "fs/promises";
import { basename, extname, join, resolve, sep } from "path";
import { PMTiles } from "pmtiles";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { createZstdDecompress } from "zlib";
import { ensurePython } from "./downloaderSetupMain";
import { syncFolder, writeDurable } from "./durableFile";
import {
	MAP_MAX_ZOOM, NEEDED_BYTES, NZ_BBOX, OFFLINE_MAP_SCHEME, OSM_URL, PARTS, PHOTON_DUMP_URL, PHOTON_JAR_URL, PHOTON_PORT, PROTOMAPS_BUILDS_URL, VALHALLA_PORT,
	javaMajor, latestProtomapsBuild, photonQuery, photonReverseQuery, pmtilesAsset, tileAddress, type OfflineMapsStatus, type OfflinePart,
} from "./lib/offlineMaps";

const windows = process.platform === "win32";
/** The pyvalhalla release this was tested with on the car (its programs and tile format). */
const PYVALHALLA = "pyvalhalla==3.9.3";
const PHOTON_IDLE_MS = 15 * 60 * 1000;
const PHOTON_START_MS = 60 * 1000;
/** A build step that prints nothing for this long has hung. Photon's import is quiet for a few minutes at a time. */
const IDLE_LIMIT_MS = 20 * 60 * 1000;

const root = () => join(app.getPath("userData"), "offline-maps");
const venvDir = () => join(root(), "venv");
const venvPython = () => join(venvDir(), windows ? "Scripts/python.exe" : "bin/python");
const venvScript = (name: string) => join(venvDir(), windows ? `Scripts/${name}.exe` : `bin/${name}`);
const routingDir = () => join(root(), "routing");
const routingConfig = () => join(routingDir(), "valhalla.json");
const tilesFile = () => join(routingDir(), "tiles.tar");
const mapFile = () => join(root(), "map", "new-zealand.pmtiles");
const searchDir = () => join(root(), "search");
const photonJar = () => join(searchDir(), "photon.jar");
const photonData = () => join(searchDir(), "photon_data");
const marker = () => join(root(), "ready.json");

interface Marker { routing?: { updated: number; bin: string }; map?: { updated: number }; search?: { updated: number; java: string } }
async function readMarker(): Promise<Marker> {
	try { return JSON.parse(await readFile(marker(), "utf8")) as Marker; } catch { return {}; }
}
async function updateMarker(change: (current: Marker) => Marker): Promise<void> {
	await mkdir(root(), { recursive: true });
	const next = change(await readMarker());
	await writeDurable(marker(), JSON.stringify(next));
}

/** Flushes a file, or everything in a folder, to the disk: half an hour of building must not be lost with the ignition a moment later. */
async function syncAll(path: string): Promise<void> {
	if ((await stat(path)).isDirectory()) {
		for (const name of await readdir(path)) await syncAll(join(path, name));
		await syncFolder(path);
		return;
	}
	const file = await open(path, "r+");
	try { await file.sync(); } finally { await file.close(); }
}

/**
 * Puts back the marker of any part whose data is there without one (the marker was lost to a power cut), instead of saying it was
 * never downloaded. Each part's data only gets its real name once it is finished, so if it is there it is whole.
 */
async function repairMarker(): Promise<void> {
	const saved = await readMarker();
	const found: Marker = {};
	const updated = async (path: string) => Math.round((await stat(path)).mtimeMs);
	if (!saved.map && existsSync(mapFile())) found.map = { updated: await updated(mapFile()) };
	if (!saved.search && existsSync(photonData()) && existsSync(photonJar())) {
		const java = await findJava();
		if (java) found.search = { updated: await updated(photonData()), java };
	}
	if (!saved.routing && existsSync(tilesFile()) && existsSync(venvPython())) {
		// Settings still naming the folder it was built in mean the switch to the new routing was cut short: it has to be built again.
		const config = await readFile(routingConfig(), "utf8").then(text => JSON.parse(text) as Record<string, any>).catch((): null => null);
		if (config?.mjolnir?.tile_extract === tilesFile()) found.routing = { updated: await updated(tilesFile()), bin: await valhallaBin() };
	}
	if (Object.keys(found).length) await updateMarker(current => ({ ...found, ...current }));
}

// ── Running programs ─────────────────────────────────────────────────────────

let installing = false;
let currentPart: OfflinePart | undefined;
let step = "";
let failure = "";
let cancel: AbortController | undefined;
const report = (text: string) => { step = text; };

/**
 * Runs a program and resolves with what it printed; rejects with its last line when it fails or is cancelled. Long builds run at
 * a lower priority on Linux, so the app stays smooth while they work.
 */
function run(command: string, args: string[], options: { signal?: AbortSignal; onLine?: (line: string) => void; stdin?: NodeJS.ReadableStream; low?: boolean; cwd?: string; env?: NodeJS.ProcessEnv; /** Resolve with all of standard output instead. */ stdout?: boolean } = {}): Promise<string> {
	return new Promise((resolve, reject) => {
		const [file, fileArgs] = options.low && !windows ? ["nice", ["-n", "10", command, ...args]] : [command, args];
		const child = spawn(file, fileArgs, { windowsHide: true, cwd: options.cwd, env: options.env, stdio: [options.stdin ? "pipe" : "ignore", "pipe", "pipe"] });
		let output = "";
		let stdout = "";
		if (options.stdout) child.stdout?.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
		let idle: NodeJS.Timeout | undefined;
		const stop = () => child.kill();
		const watch = () => { clearTimeout(idle); idle = setTimeout(stop, IDLE_LIMIT_MS); };
		// Valhalla colours its log lines; the colour codes would show in Settings as stray characters.
		// eslint-disable-next-line no-control-regex
		const lastLine = () => output.trim().split(/\r?\n/).pop()?.replace(/\u001b\[[0-9;]*m/g, "").trim().slice(0, 250) ?? "";
		const collect = (chunk: Buffer) => { watch(); output = (output + chunk.toString("utf8")).slice(-20000); options.onLine?.(lastLine()); };
		watch();
		options.signal?.addEventListener("abort", stop, { once: true });
		child.stdout?.on("data", collect);
		child.stderr?.on("data", collect);
		if (options.stdin && child.stdin) {
			// The program may stop reading early (it failed); its own exit code then says what happened.
			child.stdin.on("error", (): void => undefined);
			pipeline(options.stdin, child.stdin).catch((): void => undefined);
		}
		const done = () => { clearTimeout(idle); options.signal?.removeEventListener("abort", stop); };
		child.on("error", (error) => { done(); reject(error); });
		child.on("close", (code) => {
			done();
			if (options.signal?.aborted) reject(new Error("Cancelled."));
			else if (code === 0) resolve(options.stdout ? stdout : output.trim());
			// Windows ends a program that cannot load its libraries before it prints anything (STATUS_DLL_NOT_FOUND).
			else if (windows && code !== null && code >>> 0 === 0xc0000135) reject(new Error(`${basename(command)} could not find the libraries it needs.`));
			else reject(new Error(lastLine() || `${basename(command)} stopped without saying why (code ${code}).`));
		});
	});
}

/**
 * Downloads a file, carrying on from where an earlier attempt stopped. The part already downloaded is kept only while the file
 * on the server is the same one (If-Range), since these "latest" files are replaced every week or so.
 */
async function download(url: string, file: string, label: string, signal: AbortSignal): Promise<void> {
	const part = `${file}.part`;
	const tagFile = `${file}.part.tag`;
	await mkdir(join(file, ".."), { recursive: true });
	let have = 0;
	let tag = "";
	try { have = (await stat(part)).size; tag = await readFile(tagFile, "utf8"); } catch { have = 0; }
	const headers: Record<string, string> = {};
	if (have > 0 && tag) { headers.Range = `bytes=${have}-`; headers["If-Range"] = tag; }
	const response = await fetch(url, { headers, signal });
	if (!response.ok || !response.body) throw new Error(`Could not download ${label.toLowerCase()} (${response.status}). Check the internet connection.`);
	const resumed = response.status === 206;
	if (!resumed) have = 0;
	const total = have + (Number(response.headers.get("content-length")) || 0);
	const nextTag = response.headers.get("etag") || response.headers.get("last-modified") || "";
	await writeFile(tagFile, nextTag, "utf8");
	let received = have;
	const body = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
	body.on("data", (chunk: Buffer) => {
		received += chunk.length;
		report(`${label}… ${Math.round(received / 1e6)}${total > have ? ` of ${Math.round(total / 1e6)}` : ""} MB`);
	});
	await pipeline(body, createWriteStream(part, { flags: resumed ? "a" : "w" }), { signal });
	await syncAll(part);
	await rename(part, file);
	await rm(tagFile, { force: true });
}

/** Unpacks a .tar.gz or .zip (Windows 10 and later ship bsdtar, which reads both; it is called by path so Git's tar is not used). */
async function unpack(archive: string, into: string): Promise<void> {
	await rm(into, { recursive: true, force: true });
	await mkdir(into, { recursive: true });
	const tar = windows ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
	await run(tar, ["-xf", archive, "-C", into]);
}

async function dirBytes(path: string): Promise<number> {
	try {
		const info = await stat(path);
		if (!info.isDirectory()) return info.size;
		let total = 0;
		for (const name of await readdir(path)) total += await dirBytes(join(path, name));
		return total;
	} catch { return 0; }
}

// ── Routing (Valhalla) ───────────────────────────────────────────────────────

/**
 * The environment for pyvalhalla's programs in `bin`. On Windows their libraries are in site-packages\pyvalhalla.libs, which
 * pyvalhalla's own launchers put on PATH; run directly, the programs need the same or Windows stops them before they start.
 */
function valhallaEnv(bin: string): NodeJS.ProcessEnv | undefined {
	if (!windows) return undefined;
	const env = { ...process.env };
	const key = Object.keys(env).find(name => name.toUpperCase() === "PATH") ?? "PATH";
	env[key] = [join(bin, "..", "..", "pyvalhalla.libs"), env[key]].filter(Boolean).join(";");
	return env;
}

/** Valhalla's settings for tiles in `dir`, answering on this computer only. */
function routingSettings(base: Record<string, any>, dir: string): Record<string, any> {
	const config = structuredClone(base);
	config.mjolnir.tile_dir = join(dir, "tiles");
	config.mjolnir.tile_extract = join(dir, "tiles.tar");
	config.mjolnir.admin = join(dir, "admins.sqlite");
	// pyvalhalla has no time zone builder; without one Valhalla treats times as local, which is right for New Zealand.
	config.mjolnir.timezone = join(dir, "timezones.sqlite");
	config.mjolnir.concurrency = 2;
	config.httpd.service.listen = `tcp://127.0.0.1:${VALHALLA_PORT}`;
	return config;
}

/** Where pip put Valhalla's programs. pyvalhalla's own launchers only work with that folder on PATH, so they are run from there. */
const valhallaBin = async (): Promise<string> => (await run(venvPython(), ["-c", "import os, valhalla; print(os.path.join(os.path.dirname(valhalla.__file__), 'bin'))"])).split(/\r?\n/).pop() as string;

async function installRouting(signal: AbortSignal): Promise<void> {
	const python = await ensurePython(report);
	if (!existsSync(venvPython())) {
		report("Creating a private Python environment…");
		await run(python, ["-m", "venv", venvDir()], { signal });
	}
	report("Installing Valhalla…");
	await run(venvPython(), ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", PYVALHALLA], { signal, onLine: line => report(`Installing Valhalla… ${line}`) });
	const bin = await valhallaBin();
	const program = (name: string) => join(bin, windows ? `${name}.exe` : name);

	const osm = join(root(), "osm", "new-zealand.osm.pbf");
	if (!existsSync(osm)) await download(OSM_URL, osm, "Downloading New Zealand's roads", signal);

	const work = join(root(), "routing-new");
	await rm(work, { recursive: true, force: true });
	await mkdir(join(work, "tiles"), { recursive: true });
	const base = JSON.parse(await run(venvScript("valhalla_build_config"), [], { signal, stdout: true })) as Record<string, any>;
	const config = join(work, "valhalla.json");
	await writeFile(config, JSON.stringify(routingSettings(base, work)), "utf8");
	report("Building routing: regions…");
	const env = valhallaEnv(bin);
	await run(program("valhalla_build_admins"), ["-c", config, osm], { signal, low: true, env });
	report("Building routing: roads (about 5 minutes)…");
	let stage = "";
	await run(program("valhalla_build_tiles"), ["-c", config, osm], {
		signal, low: true, env,
		onLine: line => { const found = /Parsing|Building|Enhancing|Validating|Constructing|Creating|Filtering|Adding/i.exec(line); if (found) { stage = line.replace(/^.*\] ?/, "").slice(0, 60); report(`Building routing: ${stage}`); } },
	});
	report("Building routing: packing…");
	await run(venvScript("valhalla_build_extract"), ["-c", config, "-v"], { signal, low: true });
	await rm(join(work, "tiles"), { recursive: true, force: true });
	if (!existsSync(join(work, "tiles.tar"))) throw new Error("The routing build finished without any tiles.");

	report("Switching to the new routing…");
	await syncAll(work);
	await stopRouting();
	await rm(routingDir(), { recursive: true, force: true });
	await rename(work, routingDir());
	await writeDurable(routingConfig(), JSON.stringify(routingSettings(base, routingDir())));
	await syncFolder(root());
	await rm(osm, { force: true });
	await updateMarker(current => ({ ...current, routing: { updated: Date.now(), bin } }));
	void startRouting();
}

let routingChild: ChildProcess | undefined;
let routingWanted = false;
let routingRestarts = 0;

async function answers(url: string): Promise<boolean> {
	try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
}

/**
 * The servers outlive the app when it is killed rather than quit (the updater and the kiosk do that), and the next copy of the
 * app finds them still answering. Their process ids are kept so that copy can still stop them before replacing their data.
 */
const pidFile = (name: string) => join(root(), `${name}.pid`);
async function remember(name: string, child: ChildProcess): Promise<void> {
	if (child.pid) await writeFile(pidFile(name), String(child.pid), "utf8").catch((): void => undefined);
}
async function stopLeftover(name: string, program: string): Promise<void> {
	let pid: number;
	try { pid = Number(await readFile(pidFile(name), "utf8")); } catch { return; }
	await rm(pidFile(name), { force: true });
	if (!Number.isInteger(pid) || pid <= 0) return;
	// Only a process that is still that server: the id may since have been given to something else.
	if (!windows) {
		try { if (!(await readFile(`/proc/${pid}/cmdline`, "utf8")).includes(program)) return; } catch { return; }
	}
	await stopPid(pid);
}

/** Asks a process to stop, then forces it after a few seconds: valhalla_service ignores the polite request (SIGTERM). */
async function stopPid(pid: number): Promise<void> {
	const gone = () => { try { process.kill(pid, 0); return false; } catch { return true; } };
	for (const signal of ["SIGTERM", "SIGKILL"] as const) {
		try { process.kill(pid, signal); } catch { return; }
		for (let i = 0; i < 12; i++) {
			if (gone()) return;
			await new Promise(resolve => setTimeout(resolve, 250));
		}
	}
}
async function stopChild(child: ChildProcess | undefined): Promise<void> {
	if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
	const exited = new Promise<void>(resolve => child.once("exit", () => resolve()));
	await Promise.race([exited, stopPid(child.pid).then(() => exited)]);
}

/** Starts the routing server if its data is there. One left running by an earlier copy of the app (killed, not quit) is used as it is. */
async function startRouting(): Promise<void> {
	routingWanted = true;
	if (routingChild) return;
	const info = (await readMarker()).routing;
	if (!info || !existsSync(tilesFile()) || !existsSync(routingConfig())) return;
	if (await answers(`http://127.0.0.1:${VALHALLA_PORT}/status`)) return;
	const child = spawn(join(info.bin, windows ? "valhalla_service.exe" : "valhalla_service"), [routingConfig(), "1"], { windowsHide: true, stdio: "ignore", env: valhallaEnv(info.bin) });
	routingChild = child;
	void remember("routing", child);
	const started = Date.now();
	child.on("error", (error) => console.error("Offline routing could not start:", error.message));
	child.on("exit", () => {
		if (routingChild === child) routingChild = undefined;
		if (!routingWanted) return;
		// A crash soon after starting is counted; one after a long run starts the count again.
		routingRestarts = Date.now() - started > 60_000 ? 1 : routingRestarts + 1;
		if (routingRestarts <= 5) setTimeout(() => { void startRouting(); }, 2000 * routingRestarts);
	});
}

async function stopRouting(): Promise<void> {
	routingWanted = false;
	const child = routingChild;
	routingChild = undefined;
	await stopChild(child);
	await stopLeftover("routing", "valhalla_service");
}

// ── Map (Protomaps) ──────────────────────────────────────────────────────────

async function pmtilesTool(signal: AbortSignal): Promise<string> {
	const tool = join(root(), "bin", windows ? "pmtiles.exe" : "pmtiles");
	if (existsSync(tool)) return tool;
	report("Downloading the map tool…");
	const response = await fetch("https://api.github.com/repos/protomaps/go-pmtiles/releases/latest", { headers: { Accept: "application/vnd.github+json" }, signal });
	if (!response.ok) throw new Error(`Could not reach GitHub for the map tool (${response.status}).`);
	const release = await response.json() as { tag_name: string; assets: { name: string; browser_download_url: string }[] };
	const name = pmtilesAsset(release.tag_name);
	const asset = release.assets.find(item => item.name === name);
	if (!asset) throw new Error(`There is no map tool for this computer (${process.platform} ${process.arch}).`);
	// Not inside bin/: unpacking empties that folder first.
	const archive = join(root(), asset.name);
	await download(asset.browser_download_url, archive, "Downloading the map tool", signal);
	await unpack(archive, join(root(), "bin"));
	await rm(archive, { force: true });
	if (!existsSync(tool)) throw new Error("The map tool download did not have the tool in it.");
	return tool;
}

async function installMap(signal: AbortSignal): Promise<void> {
	const tool = await pmtilesTool(signal);
	report("Finding the newest map…");
	const builds = await fetch(PROTOMAPS_BUILDS_URL, { signal }).then(response => response.ok ? response.json() : null).catch((): null => null);
	const build = latestProtomapsBuild(builds);
	if (!build) throw new Error("Could not find the newest map. Check the internet connection.");
	const next = join(root(), "map", "new-zealand.new.pmtiles");
	await mkdir(join(root(), "map"), { recursive: true });
	await rm(next, { force: true });
	report("Downloading the map (about 300 MB)…");
	await run(tool, ["extract", `https://build.protomaps.com/${build}`, next, `--bbox=${NZ_BBOX.join(",")}`, `--maxzoom=${MAP_MAX_ZOOM}`], {
		signal,
		onLine: line => { const sizes = /transferred ([\d.]+ \w+)/i.exec(line); report(sizes ? `Downloading the map… ${sizes[1]}` : "Downloading the map…"); },
	});
	await syncAll(next);
	await closeMapReader();
	await rename(next, mapFile());
	await syncFolder(join(root(), "map"));
	await updateMarker(current => ({ ...current, map: { updated: Date.now() } }));
}

// ── Showing the map ──────────────────────────────────────────────────────────

/** The fonts and icons the offline map is drawn with: public/map in the project, copied beside the packaged app (forge.config.ts). */
const mapAssets = () => app.isPackaged ? join(process.resourcesPath, "map") : join(app.getAppPath(), "public", "map");

let mapReader: { file: FileHandle; tiles: PMTiles } | undefined;
let mapReaderOpening: Promise<{ file: FileHandle; tiles: PMTiles }> | undefined;
/** The map file, opened once and read a tile at a time. */
function openMapReader(): Promise<{ file: FileHandle; tiles: PMTiles }> {
	if (mapReader) return Promise.resolve(mapReader);
	mapReaderOpening ??= (async () => {
		const path = mapFile();
		const file = await open(path, "r");
		const tiles = new PMTiles({
			getKey: () => path,
			getBytes: async (offset: number, length: number) => {
				const data = Buffer.alloc(length);
				const { bytesRead } = await file.read(data, 0, length, offset);
				return { data: data.buffer.slice(data.byteOffset, data.byteOffset + bytesRead) as ArrayBuffer };
			},
		});
		mapReader = { file, tiles };
		return mapReader;
	})().finally(() => { mapReaderOpening = undefined; });
	return mapReaderOpening;
}
/** Lets go of the map file, so a new one can be put in its place or it can be deleted. */
async function closeMapReader(): Promise<void> {
	const reader = mapReader ?? await mapReaderOpening?.catch((): undefined => undefined);
	mapReader = undefined;
	await reader?.file.close().catch((): void => undefined);
}

const TYPES: Record<string, string> = { ".pbf": "application/x-protobuf", ".json": "application/json", ".png": "image/png" };
const headers = (type: string) => ({ "Content-Type": type, "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache" });

/** Answers bravamap:// requests: map tiles from the downloaded file, fonts and icons from the app. */
async function serveMap(request: Request): Promise<Response> {
	const url = new URL(request.url);
	const tile = tileAddress(url.host, url.pathname);
	if (tile) {
		if (!existsSync(mapFile())) return new Response(null, { status: 404, headers: headers("text/plain") });
		try {
			const found = await (await openMapReader()).tiles.getZxy(...tile);
			// No tile there (the sea, or outside New Zealand): an empty answer, which the map draws as nothing.
			if (!found) return new Response(null, { status: 204, headers: headers("application/x-protobuf") });
			return new Response(Buffer.from(found.data), { headers: headers("application/x-protobuf") });
		} catch (error) {
			await closeMapReader();
			return new Response(String((error as Error).message), { status: 500, headers: headers("text/plain") });
		}
	}
	if (url.host !== "fonts" && url.host !== "sprites") return new Response(null, { status: 404, headers: headers("text/plain") });
	const base = resolve(mapAssets(), url.host);
	const path = resolve(base, `.${decodeURIComponent(url.pathname)}`);
	if (!path.startsWith(base + sep)) return new Response(null, { status: 404, headers: headers("text/plain") });
	try { return new Response(await readFile(path), { headers: headers(TYPES[extname(path)] ?? "application/octet-stream") }); }
	// Fonts come for the Latin, Greek and Cyrillic letters only; a missing range is just drawn without those letters.
	catch { return new Response(null, { status: 404, headers: headers("text/plain") }); }
}

// ── Search (Photon) ──────────────────────────────────────────────────────────

const ownJava = () => join(root(), "java", "bin", windows ? "java.exe" : "java");
/** A Java 21 or newer already here: the computer's own, or one downloaded into the offline maps folder. */
async function findJava(): Promise<string | undefined> {
	for (const java of ["java", ownJava()]) {
		try { if ((javaMajor(await run(java, ["-version"])) ?? 0) >= 21) return java; } catch { /* Not there: try the next. */ }
	}
	return undefined;
}

async function ensureJava(signal: AbortSignal): Promise<string> {
	const found = await findJava();
	if (found) return found;
	const os = windows ? "windows" : process.platform === "darwin" ? "mac" : "linux";
	const cpu = process.arch === "arm64" ? "aarch64" : "x64";
	const archive = join(root(), windows ? "java.zip" : "java.tar.gz");
	await download(`https://api.adoptium.net/v3/binary/latest/21/ga/${os}/${cpu}/jre/hotspot/normal/eclipse`, archive, "Downloading Java", signal);
	const unpacked = join(root(), "java-unpacking");
	await unpack(archive, unpacked);
	const [top] = await readdir(unpacked);
	if (!top) throw new Error("The Java download was empty.");
	await rm(join(root(), "java"), { recursive: true, force: true });
	await rename(join(unpacked, top), join(root(), "java"));
	await rm(unpacked, { recursive: true, force: true });
	await rm(archive, { force: true });
	return ownJava();
}

async function installSearch(signal: AbortSignal): Promise<void> {
	const java = await ensureJava(signal);
	await mkdir(searchDir(), { recursive: true });
	if (!existsSync(photonJar())) await download(PHOTON_JAR_URL, photonJar(), "Downloading Photon", signal);
	const dump = join(searchDir(), "new-zealand.jsonl.zst");
	if (!existsSync(dump)) await download(PHOTON_DUMP_URL, dump, "Downloading New Zealand's places", signal);
	const work = join(root(), "search-new");
	await rm(work, { recursive: true, force: true });
	report("Building search (about 15 minutes)…");
	// Photon reads the dump as plain text; it is unpacked on the way in rather than stored unpacked (about 2 GB).
	let documents = 0;
	const output = await run(java, ["-Xmx1g", "-jar", photonJar(), "import", "-import-file", "-", "-languages", "en,mi", "-data-dir", work], {
		signal, low: true, stdin: createReadStream(dump).pipe(createZstdDecompress()),
		onLine: line => { const count = /Imported (\d+)/i.exec(line); if (count) { documents = Number(count[1]); report(`Building search… ${documents.toLocaleString("en-NZ")} places`); } },
	});
	const finished = /Finished import of (\d+)/i.exec(output);
	if (!finished || Number(finished[1]) === 0) throw new Error("Search was built without any places in it. Try again later.");
	report("Switching to the new search…");
	await syncAll(join(work, "photon_data"));
	await stopPhoton();
	await rm(photonData(), { recursive: true, force: true });
	await rename(join(work, "photon_data"), photonData());
	await syncFolder(searchDir());
	await rm(work, { recursive: true, force: true });
	await rm(dump, { force: true });
	await updateMarker(current => ({ ...current, search: { updated: Date.now(), java } }));
}

let photonChild: ChildProcess | undefined;
let photonStarting: Promise<void> | undefined;
let photonIdle: NodeJS.Timeout | undefined;

/** Makes sure the search server is answering, starting it if needed (it takes about 15 seconds on the car). */
async function ensurePhoton(): Promise<void> {
	const url = `http://127.0.0.1:${PHOTON_PORT}/api?q=a&limit=1`;
	clearTimeout(photonIdle);
	photonIdle = setTimeout(() => { void stopPhoton(); }, PHOTON_IDLE_MS);
	if (await answers(url)) return;
	if (photonStarting) return photonStarting;
	const java = (await readMarker()).search?.java;
	if (!java || !existsSync(photonData())) throw new Error("Offline search is not downloaded. Set it up in Settings, System.");
	photonStarting = (async () => {
		if (!photonChild) {
			const child = spawn(java, ["-Xmx384m", "-jar", photonJar(), "serve", "-data-dir", searchDir(), "-listen-ip", "127.0.0.1", "-listen-port", String(PHOTON_PORT)], { windowsHide: true, stdio: "ignore" });
			photonChild = child;
			void remember("search", child);
			child.on("exit", () => { if (photonChild === child) photonChild = undefined; });
			child.on("error", (error) => console.error("Offline search could not start:", error.message));
		}
		const until = Date.now() + PHOTON_START_MS;
		while (Date.now() < until) {
			if (await answers(url)) return;
			if (!photonChild) throw new Error("Offline search stopped while starting.");
			await new Promise(resolve => setTimeout(resolve, 500));
		}
		throw new Error("Offline search took too long to start.");
	})().finally(() => { photonStarting = undefined; });
	return photonStarting;
}

async function stopPhoton(): Promise<void> {
	clearTimeout(photonIdle);
	const child = photonChild;
	photonChild = undefined;
	await stopChild(child);
	await stopLeftover("search", "photon.jar");
}

// ── Settings ─────────────────────────────────────────────────────────────────

const installers: Record<OfflinePart, (signal: AbortSignal) => Promise<void>> = { routing: installRouting, map: installMap, search: installSearch };

async function status(): Promise<OfflineMapsStatus> {
	const saved = await readMarker();
	const present: Record<OfflinePart, string> = { routing: tilesFile(), map: mapFile(), search: photonData() };
	const parts = Object.fromEntries(await Promise.all(PARTS.map(async part => {
		const ready = !!saved[part] && existsSync(present[part]);
		return [part, { ready, updated: saved[part]?.updated, bytes: ready ? await dirBytes(part === "routing" ? routingDir() : present[part]) : undefined }];
	}))) as OfflineMapsStatus["parts"];
	let freeBytes: number | undefined;
	try { const disk = await statfs(app.getPath("userData")); freeBytes = disk.bavail * disk.bsize; } catch { /* Unknown. */ }
	return { supported: !!pmtilesAsset("v1"), parts, installing, part: currentPart, step, error: failure, freeBytes, routingRunning: !!routingChild || await answers(`http://127.0.0.1:${VALHALLA_PORT}/status`) };
}

async function install(parts: readonly OfflinePart[]): Promise<void> {
	const disk = await statfs(app.getPath("userData")).catch((): null => null);
	if (disk && disk.bavail * disk.bsize < NEEDED_BYTES) throw new Error(`Not enough free space: offline maps need about ${Math.round(NEEDED_BYTES / 1e9)} GB free while they set up.`);
	const problems: string[] = [];
	for (const part of parts) {
		if (cancel?.signal.aborted) break;
		currentPart = part;
		try { await installers[part](cancel!.signal); }
		catch (error) {
			if (cancel?.signal.aborted) break;
			problems.push(`${part === "routing" ? "Routing" : part === "map" ? "Map" : "Search"}: ${(error as Error).message}`);
		}
	}
	// Each part is independent: one failing (search needs Java, say) still leaves the others working.
	if (problems.length) throw new Error(problems.join(" "));
}

export function registerOfflineMapsIpc(): void {
	// The map's fetches come from Mapbox's workers, so the address has to work like a web one (fetch, CORS). Only allowed before the app is ready.
	protocol.registerSchemesAsPrivileged([{ scheme: OFFLINE_MAP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
	app.whenReady().then(() => protocol.handle(OFFLINE_MAP_SCHEME, serveMap)).catch((error: Error) => console.error("Offline map address not set up:", error.message));
	// Asked once while the map is being made, which has to decide straight away whether it can start offline.
	ipcMain.on("offline-maps:map-ready", (event) => { event.returnValue = existsSync(mapFile()); });
	ipcMain.handle("offline-maps:status", status);
	// Returns at once; Settings follows progress through the status. With no parts named, sets up the ones not downloaded yet.
	ipcMain.handle("offline-maps:install", async (_event, wanted: unknown) => {
		if (installing) return;
		const saved = await readMarker();
		const parts = Array.isArray(wanted) ? PARTS.filter(part => wanted.includes(part)) : PARTS.filter(part => !saved[part]);
		if (!parts.length) return;
		installing = true; failure = ""; step = "Starting…"; cancel = new AbortController();
		void install(parts)
			.catch((error: Error) => { failure = error.message; })
			.finally(() => { installing = false; currentPart = undefined; step = ""; cancel = undefined; });
	});
	ipcMain.handle("offline-maps:cancel", () => { cancel?.abort(); });
	ipcMain.handle("offline-maps:remove", async () => {
		if (installing) return false;
		await stopRouting();
		await stopPhoton();
		await closeMapReader();
		// Python and the venv stay (the music downloader shares the Python); the data, which is what takes the room, goes.
		for (const path of [routingDir(), join(root(), "map"), searchDir(), join(root(), "osm"), join(root(), "routing-new"), join(root(), "search-new")]) await rm(path, { recursive: true, force: true });
		await rm(marker(), { force: true });
		return true;
	});
	// Offline place search: the same answer the online Photon gives (see locationSearch.ts), from the search data on this computer.
	ipcMain.handle("offline-maps:search", async (_event, query: unknown, position: unknown) => {
		if (typeof query !== "string" || !Array.isArray(position) || position.length !== 2 || !position.every(n => typeof n === "number" && Number.isFinite(n))) throw new Error("Bad search.");
		await ensurePhoton();
		const response = await fetch(`http://127.0.0.1:${PHOTON_PORT}/api?${photonQuery(query, position as [number, number])}`, { signal: AbortSignal.timeout(8000) });
		if (!response.ok) throw new Error("Offline search is unavailable.");
		return response.json() as Promise<unknown>;
	});
	// Offline reverse geocoding: resolves a tapped map point using the local Photon index when there is no signal.
	ipcMain.handle("offline-maps:reverse", async (_event, coords: unknown) => {
		if (!Array.isArray(coords) || coords.length !== 2 || !coords.every(n => typeof n === "number" && Number.isFinite(n))) return null;
		try {
			await ensurePhoton();
			const response = await fetch(`http://127.0.0.1:${PHOTON_PORT}/reverse?${photonReverseQuery(coords as [number, number])}`, { signal: AbortSignal.timeout(5000) });
			if (!response.ok) return null;
			return response.json() as Promise<unknown>;
		} catch {
			return null;
		}
	});
	app.whenReady().then(async () => {
		await repairMarker().catch((cause: unknown) => console.warn("Offline maps marker not checked:", cause));
		await startRouting();
	}).catch((): void => undefined);
	app.on("will-quit", () => {
		routingWanted = false;
		cancel?.abort();
		// The routing server only reads its data and ignores SIGTERM; Photon stops properly when asked.
		routingChild?.kill("SIGKILL");
		photonChild?.kill();
	});
}
