const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const EventEmitter = require("node:events");
const crypto = require("node:crypto");
const ts = require("typescript");

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "brava-downloader-test-"));
const handlers = {};
const commands = [];
const filename = path.resolve("src/downloaderSetupMain.ts");
const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
const originalRequire = loaded.require.bind(loaded);
// Every program "works"; tar makes the unpacked python folder, and venv makes the environment's Python.
function fakeSpawn(command, args) {
	commands.push([command, ...args]);
	const child = new EventEmitter();
	child.stdout = new EventEmitter();
	child.stderr = new EventEmitter();
	child.kill = () => {};
	setImmediate(() => {
		if (/tar(\.exe)?$/.test(command)) {
			const exe = path.join(args[args.indexOf("-C") + 1], "python", process.platform === "win32" ? "python.exe" : "bin/python3");
			fs.mkdirSync(path.dirname(exe), { recursive: true });
			fs.writeFileSync(exe, "");
		}
		if (args.includes("imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())") || args.some(a => String(a).includes("get_ffmpeg_exe"))) child.stdout.emit("data", Buffer.from("/x/ffmpeg\n"));
		child.emit("close", 0);
	});
	return child;
}
loaded.require = name => {
	if (name === "electron") return { app: { getPath: () => testDir }, ipcMain: { handle: (key, fn) => { handlers[key] = fn; } } };
	if (name === "child_process") return { spawn: fakeSpawn };
	return originalRequire(name);
};
loaded._compile(code, filename);
const setup = loaded.exports;

test("maps computers to python-build-standalone builds", () => {
	assert.equal(setup.pythonTarget("win32", "x64"), "x86_64-pc-windows-msvc");
	assert.equal(setup.pythonTarget("linux", "arm64"), "aarch64-unknown-linux-gnu");
	assert.equal(setup.pythonTarget("linux", "x64"), "x86_64-unknown-linux-gnu");
	assert.equal(setup.pythonTarget("darwin", "arm64"), "aarch64-apple-darwin");
	assert.equal(setup.pythonTarget("linux", "ia32"), undefined);
	assert.equal(setup.pythonAssetName("x86_64-pc-windows-msvc", "3.12.13", "20260303"), "cpython-3.12.13+20260303-x86_64-pc-windows-msvc-install_only.tar.gz");
});

test("installs without a Python on the computer, falling back to the latest release when the pinned build is gone", async () => {
	const archive = Buffer.from("not really a tarball");
	const target = setup.pythonTarget();
	const latestName = `cpython-3.12.99+29990101-${target}-install_only.tar.gz`;
	const fetched = [];
	global.fetch = async (url, options = {}) => {
		fetched.push(`${options.method || "GET"} ${url}`);
		if (options.method === "HEAD") return new Response(null, { status: 404 });
		if (url.includes("api.github.com")) return Response.json({ tag_name: "29990101", assets: [
			{ name: `cpython-3.13.1+29990101-${target}-install_only.tar.gz`, browser_download_url: "https://example.test/wrong" },
			{ name: latestName, browser_download_url: "https://example.test/python.tar.gz" },
		] });
		if (url.endsWith("SHA256SUMS")) return new Response(`${crypto.createHash("sha256").update(archive).digest("hex")}  ${latestName}\n`);
		if (url === "https://example.test/python.tar.gz") return new Response(archive, { headers: { "content-length": String(archive.length) } });
		return new Response(null, { status: 404 });
	};
	setup.registerDownloaderSetupIpc();
	await handlers["downloader:install"]();
	let status;
	for (let i = 0; i < 200; i++) { status = await handlers["downloader:status"](); if (!status.installing) break; await new Promise(r => setTimeout(r, 10)); }
	assert.equal(status.error, "");
	const root = path.join(testDir, "downloader");
	assert.ok(fs.existsSync(path.join(root, "ready.json")), "install finished");
	assert.ok(!fs.existsSync(path.join(root, "python.tar.gz")), "archive cleaned up");
	const privatePython = path.join(root, "python", process.platform === "win32" ? "python.exe" : "bin/python3");
	assert.ok(commands.some(c => c[0] === privatePython && c.includes("venv")), "venv is made with the downloaded Python");
	assert.ok(!commands.some(c => ["python", "python3", "py"].includes(c[0]) && c.includes("-m")), "never installs with a system Python");
	assert.ok(fetched.includes("GET https://example.test/python.tar.gz"));
});

test("rejects a damaged download", async () => {
	fs.rmSync(path.join(testDir, "downloader"), { recursive: true, force: true });
	const fetchOk = global.fetch;
	global.fetch = async (url, options = {}) => url.endsWith("SHA256SUMS") ? new Response("0000  " + setup.pythonAssetName(setup.pythonTarget()) + "\n") : options.method === "HEAD" ? new Response(null) : new Response(Buffer.from("x"));
	await handlers["downloader:install"]();
	let status;
	for (let i = 0; i < 200; i++) { status = await handlers["downloader:status"](); if (!status.installing) break; await new Promise(r => setTimeout(r, 10)); }
	assert.match(status.error, /damaged/);
	global.fetch = fetchOk;
});
