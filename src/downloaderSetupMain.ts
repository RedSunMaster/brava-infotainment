/**
 * Installs the Spotify downloader from Settings: CSVMusic, FFmpeg and Deno, all with pip into a private virtual environment in
 * the app's data folder, so it needs no administrator password. Only Python 3.10 or newer has to be on the computer already.
 */
import { app, ipcMain } from "electron";
import { spawn } from "child_process";
import { existsSync, readFileSync } from "fs";
import { mkdir, rm, writeFile } from "fs/promises";
import { delimiter, dirname, isAbsolute, join } from "path";

/** The CSVMusic version the app was written against (see OFFLINE_MUSIC.md). */
const CSVMUSIC = "https://github.com/angall1/CSVMusic/archive/877603adfd51a3972f4ffd0ace6ae3703126f3b9.zip";
const IDLE_LIMIT_MS = 10 * 60 * 1000;
const windows = process.platform === "win32";

const root = () => join(app.getPath("userData"), "downloader");
const venvDir = () => join(root(), "venv");
const venvPython = () => join(venvDir(), windows ? "Scripts/python.exe" : "bin/python");
/** Written only after a whole install has worked. */
const marker = () => join(root(), "ready.json");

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

/** A Python that CSVMusic's pinned packages exist for (3.10 to 3.13). The newest on the computer is often too new, so ask by version. */
async function systemPython(): Promise<string[]> {
	const versions = ["3.13", "3.12", "3.11", "3.10"];
	const candidates = windows
		? [...versions.map(version => ["py", `-${version}`]), ["python"]]
		: [["python3"], ...versions.map(version => [`python${version}`])];
	for (const candidate of candidates) {
		try { await run(candidate[0], [...candidate.slice(1), "-c", "import sys; sys.exit(0 if (3, 10) <= sys.version_info < (3, 14) else 1)"]); return candidate; } catch { /* Try the next one. */ }
	}
	throw new Error("Install Python 3.10 to 3.13 on this computer first. Newer versions do not work with CSVMusic yet.");
}

async function install(): Promise<void> {
	const python = await systemPython();
	await rm(marker(), { force: true });
	await mkdir(root(), { recursive: true });
	step = "Creating a private Python environment…";
	try { await run(python[0], [...python.slice(1), "-m", "venv", "--clear", venvDir()]); }
	catch (error) { throw new Error(`Could not create the environment${windows ? "" : " (on Ubuntu or Debian, install the python3-venv package)"}. ${(error as Error).message}`); }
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
		installing = true; failure = ""; step = "Looking for Python…";
		void install()
			.catch((error: Error) => { failure = error.message; })
			.finally(() => { installing = false; step = ""; });
	});
}
