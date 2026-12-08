/**
 * Installs the Spotify downloader from Settings: CSVMusic, FFmpeg and Deno, all with pip into a private virtual environment in
 * the app's data folder, so it needs no administrator password. Python itself is downloaded too (a standalone build from
 * python-build-standalone), so nothing has to be on the computer already.
 */
import { app, ipcMain } from "electron";
import { spawn } from "child_process";
import { createHash } from "crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync } from "fs";
import { mkdir, rename, rm, writeFile } from "fs/promises";
import { delimiter, dirname, isAbsolute, join } from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";

/** The CSVMusic version the app was written against (see OFFLINE_MUSIC.md). */
const CSVMUSIC = "https://github.com/angall1/CSVMusic/archive/877603adfd51a3972f4ffd0ace6ae3703126f3b9.zip";
const IDLE_LIMIT_MS = 10 * 60 * 1000;
const windows = process.platform === "win32";

const root = () => join(app.getPath("userData"), "downloader");
const venvDir = () => join(root(), "venv");
const venvPython = () => join(venvDir(), windows ? "Scripts/python.exe" : "bin/python");
/** Written only after a whole install has worked. */
const marker = () => join(root(), "ready.json");

/**
 * The standalone Python the downloader runs on. CSVMusic's pinned packages exist for 3.10 to 3.13, so this stays on 3.12.
 * If this exact build is ever removed, the newest 3.12 build of the latest release is used instead.
 */
export const PYTHON_RELEASE = "20260303";
export const PYTHON_VERSION = "3.12.13";
const PYTHON_REPO = "astral-sh/python-build-standalone";
const pythonDir = () => join(root(), "python");
const privatePython = () => join(pythonDir(), windows ? "python.exe" : "bin/python3");

/** The python-build-standalone name for this computer, or undefined where there is no build. */
export function pythonTarget(platform: string = process.platform, arch: string = process.arch): string | undefined {
	const cpu = arch === "x64" ? "x86_64" : arch === "arm64" ? "aarch64" : undefined;
	if (!cpu) return undefined;
	if (platform === "win32") return `${cpu}-pc-windows-msvc`;
	if (platform === "linux") return `${cpu}-unknown-linux-gnu`;
	if (platform === "darwin") return `${cpu}-apple-darwin`;
	return undefined;
}

export function pythonAssetName(target: string, version = PYTHON_VERSION, release = PYTHON_RELEASE): string {
	return `cpython-${version}+${release}-${target}-install_only.tar.gz`;
}

const assetUrl = (release: string, name: string) => `https://github.com/${PYTHON_REPO}/releases/download/${release}/${encodeURIComponent(name)}`;

/** The Python that runs CSVMusic, and the environment it needs to find FFmpeg and Deno. */
export function downloaderCommand(): { python: string; env: NodeJS.ProcessEnv } {
	let ffmpeg: string | undefined;
	try { if (existsSync(venvPython())) ffmpeg = JSON.parse(readFileSync(marker(), "utf8")).ffmpeg; } catch { /* Not installed from the app. */ }
	// CSVMUSIC_PYTHON, set by hand, still wins.
	const python = process.env.CSVMUSIC_PYTHON || (ffmpeg ? venvPython() : windows ? "python" : "python3");
	const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: "1" };
	if (isAbsolute(python)) env.PATH = `${dirname(python)}${delimiter}${process.env.PATH || ""}`;
	if (ffmpeg && python === venvPython()) env.FFMPEG_BIN = ffmpeg;
	return { python, env };
}

/** Runs a program and resolves with what it printed; rejects with its last line when it fails. */
function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env, onLine?: (line: string) => void): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { windowsHide: true, env });
		let output = "";
		let idle: NodeJS.Timeout | undefined;
		const watch = () => { clearTimeout(idle); idle = setTimeout(() => child.kill(), IDLE_LIMIT_MS); };
		const lastLine = () => output.trim().split(/\r?\n/).pop()?.slice(0, 250) ?? "";
		const collect = (chunk: Buffer) => { watch(); output = (output + chunk.toString("utf8")).slice(-8000); onLine?.(lastLine()); };
		watch();
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		child.on("error", (error) => { clearTimeout(idle); reject(error); });
		child.on("close", (code) => { clearTimeout(idle); if (code === 0) resolve(output.trim()); else reject(new Error(lastLine() || "It stopped without saying why.")); });
	});
}

export interface DownloaderStatus { csvmusic: boolean; ffmpeg: boolean; deno: boolean; installing: boolean; step: string; error: string }
let installing = false;
let step = "";
let failure = "";

const CHECK = [
	"import importlib.util, json, os, shutil",
	"def found(name):",
	"    try: return importlib.util.find_spec(name) is not None",
	"    except ImportError: return False",
	"print(json.dumps({'csvmusic': found('csvmusic.download_csv'), 'ffmpeg': bool(shutil.which(os.environ.get('FFMPEG_BIN') or 'ffmpeg')), 'deno': bool(shutil.which(os.environ.get('DENO_BIN') or 'deno'))}))",
].join("\n");

async function status(): Promise<DownloaderStatus> {
	let parts = { csvmusic: false, ffmpeg: false, deno: false };
	if (!installing) {
		const { python, env } = downloaderCommand();
		try { parts = JSON.parse((await run(python, ["-c", CHECK], env)).split(/\r?\n/).pop() as string); } catch { /* No Python: nothing is installed. */ }
	}
	return { ...parts, installing, step, error: failure };
}

/** The pinned build, or the newest 3.12 build of the latest release when the pinned one cannot be found. */
async function pythonDownload(target: string): Promise<{ url: string; name: string; release: string }> {
	const name = pythonAssetName(target);
	const pinned = { url: assetUrl(PYTHON_RELEASE, name), name, release: PYTHON_RELEASE };
	try { if ((await fetch(pinned.url, { method: "HEAD" })).ok) return pinned; } catch { /* Ask GitHub for the latest release below. */ }
	const response = await fetch(`https://api.github.com/repos/${PYTHON_REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
	if (!response.ok) throw new Error(`Could not reach GitHub to download Python (${response.status}). Check the internet connection.`);
	const latest = await response.json() as { tag_name: string; assets: { name: string; browser_download_url: string }[] };
	const pattern = new RegExp(`^cpython-3\\.12\\.\\d+\\+${latest.tag_name}-${target}-install_only\\.tar\\.gz$`);
	const asset = latest.assets.find(candidate => pattern.test(candidate.name));
	if (!asset) throw new Error(`No Python 3.12 download for ${target} in the latest python-build-standalone release.`);
	return { url: asset.browser_download_url, name: asset.name, release: latest.tag_name };
}

/** Checks the download against the release's SHA256SUMS. A release without that file is accepted. */
async function verify(file: string, name: string, release: string): Promise<void> {
	let sums: string;
	try {
		const response = await fetch(assetUrl(release, "SHA256SUMS"));
		if (!response.ok) return;
		sums = await response.text();
	} catch { return; }
	const expected = sums.split(/\r?\n/).map(line => line.trim().split(/\s+/)).find(parts => parts[1]?.replace(/^\*/, "") === name)?.[0];
	if (!expected) return;
	const hash = createHash("sha256");
	await pipeline(createReadStream(file), hash);
	if (hash.digest("hex") !== expected.toLowerCase()) throw new Error("The Python download was damaged. Try again.");
}

/**
 * Downloads and unpacks a private Python into the downloader folder, unless one is already there and works. Offline maps uses
 * the same one (offlineMapsMain.ts), so it is downloaded once. `report` hears what it is doing.
 */
export async function ensurePython(report: (text: string) => void = text => { step = text; }): Promise<string> {
	if (existsSync(privatePython())) {
		try { await run(privatePython(), ["-c", "import sys, venv; sys.exit(0 if (3, 10) <= sys.version_info < (3, 14) else 1)"]); return privatePython(); } catch { /* Damaged: download it again. */ }
	}
	const target = pythonTarget();
	if (!target) throw new Error(`There is no Python download for this computer (${process.platform} ${process.arch}).`);
	report("Downloading Python…");
	await mkdir(root(), { recursive: true });
	const { url, name, release } = await pythonDownload(target);
	const archive = join(root(), "python.tar.gz");
	const unpacked = join(root(), "python-unpacking");
	await rm(unpacked, { recursive: true, force: true });
	try {
		const response = await fetch(url);
		if (!response.ok || !response.body) throw new Error(`Could not download Python (${response.status}).`);
		const total = Number(response.headers.get("content-length")) || 0;
		let received = 0;
		const body = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
		body.on("data", (chunk: Buffer) => {
			received += chunk.length;
			report(`Downloading Python… ${Math.round(received / 1e6)}${total ? ` of ${Math.round(total / 1e6)}` : ""} MB`);
		});
		await pipeline(body, createWriteStream(archive));
		report("Checking the Python download…");
		await verify(archive, name, release);
		report("Unpacking Python…");
		await mkdir(unpacked, { recursive: true });
		// Windows 10 and later ship bsdtar; call it by path so another tar on PATH (Git's) is not used instead.
		const tar = windows ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
		await run(tar, ["-xzf", archive, "-C", unpacked]);
		await rm(pythonDir(), { recursive: true, force: true });
		await rename(join(unpacked, "python"), pythonDir());
	} finally {
		await rm(archive, { force: true });
		await rm(unpacked, { recursive: true, force: true });
	}
	await run(privatePython(), ["-c", "import venv"]);
	return privatePython();
}

async function install(): Promise<void> {
	await rm(marker(), { force: true });
	await mkdir(root(), { recursive: true });
	const python = await ensurePython();
	step = "Creating a private Python environment…";
	try { await run(python, ["-m", "venv", "--clear", venvDir()]); }
	catch (error) { throw new Error(`Could not create the environment. ${(error as Error).message}`); }
	const progress = (label: string) => (line: string) => { step = `${label} ${line}`; };
	const pip = (label: string, packages: string[]) => { step = label; return run(venvPython(), ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", ...packages], process.env, progress(label)); };
	await pip("Installing CSVMusic…", [CSVMUSIC]);
	await pip("Installing FFmpeg and Deno…", ["imageio-ffmpeg", "deno"]);
	step = "Checking…";
	const ffmpeg = (await run(venvPython(), ["-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"])).split(/\r?\n/).pop() as string;
	await run(venvPython(), ["-c", "import csvmusic.download_csv"]);
	await writeFile(marker(), JSON.stringify({ ffmpeg }), "utf8");
}

export function registerDownloaderSetupIpc() {
	ipcMain.handle("downloader:status", status);
	// Returns at once; Settings follows progress through the status.
	ipcMain.handle("downloader:install", () => {
		if (installing) return;
		installing = true; failure = ""; step = "Getting Python…";
		void install()
			.catch((error: Error) => { failure = error.message; })
			.finally(() => { installing = false; step = ""; });
	});
}
