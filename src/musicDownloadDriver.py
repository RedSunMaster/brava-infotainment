# Brava's driver for CSVMusic: downloads one part of a Spotify playlist into OUT/Playlist and writes Playlist.m3u8.
#
# CSVMusic's own command line looks up every song before it downloads any, then downloads one song at a time: each
# with a yt-dlp attempt that always fails first (the web_embedded client), a second yt-dlp process that works, and an
# FFmpeg re-encode to MP3. This driver uses CSVMusic's matching and tagging but:
#  - downloads each song as soon as it is matched, a few at a time, while the next songs are being matched;
#  - keeps YouTube's own AAC (M4A) audio, so nothing is re-encoded (MP3 V0 was bigger and slower for no gain);
#  - runs yt-dlp in this process with the client that works, and falls back to CSVMusic's full download otherwise;
#  - only searches YouTube videos when YouTube Music has no confident match (CSVMusic always searches both, and a
#    confident song result always wins over a video, so the match is the same);
#  - skips songs a previous, interrupted run already saved, so a part carries on where it left off;
#  - takes a song already on the car (in another download, or an older copy of this one) from there instead of
#    downloading it again: a hard link, so it takes no more space, or a copy where links are not possible.
# Exit codes follow CSVMusic: 0 all saved, 2 some not saved, 1 nothing could be done.
import argparse, json, os, pathlib, shutil, sys, tempfile, threading, time, unicodedata
from concurrent.futures import ThreadPoolExecutor

# Ordered from what is wanted to what will do. 140 is AAC at about 130 kbps; 139 is HE-AAC at about 48 kbps.
FORMATS = {
	"normal": "140/bestaudio[ext=m4a]",
	"low": "139/bestaudio[ext=m4a][abr<=80]/140/bestaudio[ext=m4a]",
}


def song_key(text):
	"""The same song's file name, whatever characters were left out of it. Brava's songKey (localLibrary.ts) matches it."""
	return "".join(ch for ch in unicodedata.normalize("NFKD", text).lower() if ch.isalnum())


def load_have(path):
	"""Songs already on the car, by song_key of their file name, from the list Brava writes before each part."""
	have = {}
	if not path:
		return have
	try:
		with open(path, encoding="utf-8") as listed:
			for file in json.load(listed):
				have.setdefault(song_key(pathlib.Path(file).stem), pathlib.Path(file))
	except (OSError, ValueError) as exc:
		print(f"[WARN] Cannot read the songs already saved: {exc}", flush=True)
	return have


def has_audio(path):
	"""Whether a song is really there. One saved just before the car was switched off could come back as an empty file."""
	try:
		return path.is_file() and path.stat().st_size > 0
	except OSError:
		return False


def flush(path):
	"""Puts a finished file on the disk before it gets its name, so a power cut cannot leave an empty song under that name."""
	with open(path, "rb+") as written:
		os.fsync(written.fileno())


def flush_folder(path):
	"""Puts a folder's list of names on the disk. Windows does not allow it."""
	if os.name == "nt":
		return
	folder = os.open(path, os.O_RDONLY)
	try:
		os.fsync(folder)
	finally:
		os.close(folder)


def main(argv):
	parser = argparse.ArgumentParser(prog="brava-download")
	parser.add_argument("--csv", required=True)
	parser.add_argument("--out", required=True)
	parser.add_argument("--quality", choices=sorted(FORMATS), default="normal")
	parser.add_argument("--downloads", type=int, default=3, help="songs downloaded at the same time")
	parser.add_argument("--searches", type=int, default=2, help="songs looked up at the same time")
	parser.add_argument("--have", default="", help="JSON list of song files already on the car, reused instead of downloaded")
	parser.add_argument("--limit-rate", type=int, default=0, help="bytes per second for all downloads together (to test a slow link)")
	args = parser.parse_args(argv)

	from csvmusic.core.csv_import import load_csv, tracks_from_csv
	from csvmusic.core import ytmusic_match as match
	from csvmusic.core.downloader import download_m4a, track_cover_bytes, tag_file, write_m3u, sanitize_name, _safe
	from csvmusic.core.log import log
	from ytmusicapi import YTMusic
	import yt_dlp

	try:
		tracks = tracks_from_csv(load_csv(args.csv), None)
	except (OSError, ValueError) as exc:
		print(f"[ERROR] Cannot read CSV: {exc}", flush=True)
		return 1
	if not tracks:
		print("No tracks selected.", flush=True)
		return 1
	playlist = tracks[0]["playlist"] or "Playlist"
	out_root = pathlib.Path(args.out)
	dest = out_root / sanitize_name(playlist)
	dest.mkdir(parents=True, exist_ok=True)
	# Half-downloaded songs of a run that was stopped (the car was switched off).
	for stale in dest.glob(".brava-*"):
		shutil.rmtree(stale, ignore_errors=True)
	total = len(tracks)
	target = lambda t: dest / (_safe(f"{t['artists']} - {t['title']}") + ".m4a")

	have = load_have(args.have)

	def reuse(track):
		"""Takes the song from another download on the car, if it is there. True when it was."""
		found = have.get(song_key(target(track).stem))
		if not found or not has_audio(found):
			return False
		try:
			# An empty file left by a power cut is in the way of the link.
			target(track).unlink(missing_ok=True)
			try:
				os.link(found, target(track))
			except OSError:
				with tempfile.TemporaryDirectory(dir=dest, prefix=".brava-") as staging:
					copy = pathlib.Path(staging) / "copy.m4a"
					shutil.copyfile(found, copy)
					flush(copy)
					os.replace(copy, target(track))
			return True
		except OSError as exc:
			log(f"brava driver could not reuse {found}: {exc}")
			return False

	lock = threading.Lock()
	saved = {}  # index -> track
	failed = 0
	counts = {"matched": 0}

	def publish():
		"""Rewrites the part's playlist with the songs saved so far, so Brava can list them while the rest download.
		Called with the lock held. The file is flushed before it replaces the old one, so a power cut leaves a whole list, and
		the folder after it, which keeps the names of the songs saved so far too."""
		done = [saved[i] for i in sorted(saved)]
		if not done:
			return
		try:
			temporary = write_m3u(out_root, playlist, done, "m4a", suffix=".brava.tmp")
			with open(temporary, "rb+") as written:
				os.fsync(written.fileno())
			os.replace(temporary, dest / f"{sanitize_name(playlist)}.m3u8")
			flush_folder(dest)
		except OSError as exc:
			log(f"brava driver could not write the playlist: {exc}")

	def report(text):
		with lock:
			print(f"{len(saved)} of {total} saved, {counts['matched']} matched. {text}"[:240], flush=True)

	local = threading.local()

	def ytmusic():
		if not hasattr(local, "yt"):
			local.yt = YTMusic()
		return local.yt

	def find(track):
		yt = ytmusic()
		try:
			options = match._rank_candidates(yt, track, source_mode="music")
			if options and options[0]["score"] >= match.CONFIDENCE_MIN:
				return options[0]
		except Exception:
			pass
		best, _score, _options = match.find_best(yt, track)
		return best

	class Quiet:
		def debug(self, msg): pass
		def info(self, msg): pass
		def warning(self, msg): pass
		def error(self, msg): log(f"brava driver yt-dlp: {msg}")

	ffmpeg = os.environ.get("FFMPEG_BIN")

	def fetch(video_id, work):
		"""Fast path: yt-dlp in this process with its default clients, native M4A, no re-encode."""
		options = {
			"format": FORMATS[args.quality],
			"outtmpl": str(work / "source.%(ext)s"),
			"noplaylist": True, "quiet": True, "no_warnings": True, "noprogress": True, "logger": Quiet(),
			"retries": 5, "fragment_retries": 5, "socket_timeout": 30, "overwrites": True,
		}
		if ffmpeg:
			options["ffmpeg_location"] = ffmpeg
		if args.limit_rate:
			options["ratelimit"] = max(1, args.limit_rate // max(1, args.downloads))
		with yt_dlp.YoutubeDL(options) as ydl:
			ydl.download([f"https://music.youtube.com/watch?v={video_id}"])
		found = [p for p in work.iterdir() if p.name.startswith("source.") and p.suffix == ".m4a"]
		if not found:
			raise RuntimeError("no M4A audio was saved")
		return found[0]

	def download(index, track, video_id):
		nonlocal failed
		name = f"{track['artists']} — {track['title']}"
		try:
			with tempfile.TemporaryDirectory(dir=dest, prefix=".brava-") as staging:
				work = pathlib.Path(staging)
				try:
					audio = fetch(video_id, work)
				except Exception as exc:
					log(f"brava driver fast path failed video_id={video_id}: {exc}")
					audio = download_m4a(video_id, work / "fallback", "song")
				tag_file(audio, track, track_cover_bytes(track, video_id))
				flush(audio)
				os.replace(audio, target(track))
			with lock:
				saved[index] = track
				publish()
			report(f"Saved {name}")
		except Exception as exc:
			with lock:
				failed += 1
			log(f"brava driver download failed video_id={video_id}: {exc}")
			report(f"Failed {name}: {str(exc)[:100]}")

	downloads = ThreadPoolExecutor(max_workers=max(1, args.downloads))

	def look_up(index, track):
		nonlocal failed
		name = f"{track['artists']} — {track['title']}"
		try:
			best = find(track)
		except Exception as exc:
			best = None
			log(f"brava driver match failed: {exc}")
		time.sleep(match.RATE_LIMIT_S)
		if not best:
			with lock:
				failed += 1
			report(f"No match for {name}")
			return
		with lock:
			counts["matched"] += 1
		downloads.submit(download, index, track, best["videoId"])

	print(f"Tracks selected: {total}", flush=True)
	reused = 0
	with ThreadPoolExecutor(max_workers=max(1, args.searches)) as searches:
		for index, track in enumerate(tracks):
			# Saved by an earlier run that was interrupted.
			already = has_audio(target(track))
			if already or reuse(track):
				reused += 0 if already else 1
				saved[index] = track
				counts["matched"] += 1
				continue
			searches.submit(look_up, index, track)
	downloads.shutdown(wait=True)

	done = [saved[i] for i in sorted(saved)]
	with lock:
		publish()
	missing = total - len(done)
	if reused:
		print(f"{reused} already on the car, not downloaded again.", flush=True)
	print(f"Done: {len(done)} of {total} saved" + (f", {missing} not saved." if missing else "."), flush=True)
	log(f"brava driver done: selected={total} saved={len(done)} not_saved={missing}")
	return 0 if not missing else 2 if done else 1


if __name__ == "__main__":
	sys.exit(main(sys.argv[1:]))
