// Brava's CSVMusic driver, run for real with stand-ins for CSVMusic and YouTube: songs are flushed before they are named,
// and ones a power cut left empty are not taken for saved.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const python = ["python3", "python"].find(name => spawnSync(name, ["-c", "import sys; sys.exit(sys.version_info < (3, 10))"]).status === 0);
const STAND_INS = {
 "csvmusic/__init__.py": "",
 "csvmusic/core/__init__.py": "",
 "csvmusic/core/csv_import.py": "import json\ndef load_csv(path): return json.load(open(path, encoding='utf-8'))\ndef tracks_from_csv(rows, _): return rows\n",
 "csvmusic/core/ytmusic_match.py": "CONFIDENCE_MIN = 1\nRATE_LIMIT_S = 0\ndef _rank_candidates(yt, track, source_mode): return [{'score': 2, 'videoId': track['title']}]\ndef find_best(yt, track): return None, 0, []\n",
 "csvmusic/core/downloader.py": `
def _safe(text): return text
def sanitize_name(text): return text
def track_cover_bytes(track, video_id): return None
def tag_file(audio, track, cover):
\twith open(audio, "ab") as file: file.write(b" tagged")
def download_m4a(video_id, folder, kind): raise RuntimeError("not on YouTube")
def write_m3u(root, playlist, tracks, extension, suffix):
\tpath = root / playlist / (playlist + suffix)
\tpath.write_text("#EXTM3U\\n" + "\\n".join(f"{t['artists']} - {t['title']}.{extension}" for t in tracks), encoding="utf-8")
\treturn path
`,
 "csvmusic/core/log.py": "def log(text): pass\n",
 "ytmusicapi.py": "class YTMusic: pass\n",
 "yt_dlp.py": `
class YoutubeDL:
\tdef __init__(self, options): self.options = options
\tdef __enter__(self): return self
\tdef __exit__(self, *_): return False
\tdef download(self, urls):
\t\twith open(self.options["outtmpl"] % {"ext": "m4a"}, "wb") as file: file.write(b"downloaded")
`,
 // Runs the driver, listing each flush and each file that takes its name, in order.
 "run.py": `
import os, runpy, sys
steps = open(sys.argv[1], "w", encoding="utf-8")
fsync, replace = os.fsync, os.replace
flushed = {}
def note_fsync(handle):
\tfsync(handle)
\tflushed[os.fstat(handle).st_ino] = True
def note_replace(source, target):
\tsteps.write(f"{os.path.basename(target)}|{'flushed' if os.stat(source).st_ino in flushed else 'not flushed'}\\n"); steps.flush()
\treplace(source, target)
os.fsync, os.replace = note_fsync, note_replace
if sys.argv[2] == "no-links":
\tdef link(*_): raise OSError("no links here")
\tos.link = link
sys.argv = sys.argv[3:]
runpy.run_path(sys.argv[0], run_name="__main__")
`,
};

for (const links of ["links", "no-links"]) test(`songs saved by the driver survive a power cut (${links})`, { skip: python ? false : "Python is not installed" }, () => {
 const dir = mkdtempSync(join(tmpdir(), "brava-music-driver-"));
 try {
  const modules = join(dir, "modules"), out = join(dir, "part"), songs = join(out, "Playlist"), other = join(dir, "other");
  for (const folder of [join(modules, "csvmusic", "core"), songs, other]) mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(STAND_INS)) writeFileSync(join(modules, name), text);
  const titles = ["Kept", "Emptied", "New", "Elsewhere", "Empty elsewhere"];
  writeFileSync(join(dir, "list.json"), JSON.stringify(titles.map(title => ({ title, artists: "Artist", playlist: "Playlist" }))));
  const file = title => `Artist - ${title}.m4a`;
  writeFileSync(join(songs, file("Kept")), "kept");
  writeFileSync(join(songs, file("Emptied")), "");
  // This one is empty here and whole in another download.
  writeFileSync(join(songs, file("Elsewhere")), "");
  writeFileSync(join(other, file("Elsewhere")), "elsewhere");
  writeFileSync(join(other, file("Empty elsewhere")), "");
  writeFileSync(join(dir, "have.json"), JSON.stringify(["Elsewhere", "Empty elsewhere"].map(title => join(other, file(title)))));
  const run = spawnSync(python, [join(modules, "run.py"), join(dir, "steps.txt"), links, resolve("src/musicDownloadDriver.py"), "--csv", join(dir, "list.json"), "--out", out, "--have", join(dir, "have.json")], { encoding: "utf8", env: { ...process.env, PYTHONPATH: modules, PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE: "1" } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const text = title => readFileSync(join(songs, file(title)), "utf8");
  assert.equal(text("Kept"), "kept", "a song already saved is not downloaded again");
  assert.equal(text("Elsewhere"), "elsewhere", "a song in another download is taken from there");
  for (const title of ["Emptied", "New", "Empty elsewhere"]) assert.equal(text(title), "downloaded tagged", `${title} is downloaded`);
  assert.deepEqual(readdirSync(songs).sort(), [...titles.map(file), "Playlist.m3u8"].sort(), "nothing half-done is left behind");
  const steps = readFileSync(join(dir, "steps.txt"), "utf8").trim().split("\n");
  assert.equal(steps.filter(step => step.includes(".m4a|")).length, links === "links" ? 3 : 4);
  assert.deepEqual(steps.filter(step => !step.trim().endsWith("|flushed")), [], "every file is flushed before it takes its name");
 } finally { rmSync(dir, { recursive: true, force: true }); }
});
