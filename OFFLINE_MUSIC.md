# Offline music

Music on the car is part of the one library and plays in the one music player. Open the player, then Library:

- **Downloaded** lists everything on the car (downloads and imports). While parked, import audio files or an M3U/M3U8 playlist there, update or remove copies, and see the space downloads use.
- **Playlists** and **Albums** mark what has been downloaded. Without Spotify (not connected, or offline) they show the copies on the car.
- **Search** lists matches on the car first. **Queue** shows the queue of whatever is playing.

Playlist entries can be absolute paths or paths relative to the playlist file; online URLs are ignored. Importing saves references to the original files, so keep the files in place and available on the car computer. Removing an imported playlist does not delete its audio files.

The player, the music card and the dock buttons control whichever played last. Starting music on the car pauses Spotify (which may be unreachable while offline), and starting Spotify, from the app or another device, pauses the car's music.

MP3, M4A, AAC, WAV, OGG and FLAC files are accepted; playback depends on the codecs in the installed Electron build. Missing or unreadable files report an error. M3U files with paths from another computer may need their paths adjusted before importing.

## Spotify playlist downloads

Brava uses the separate CSVMusic headless downloader. To set it up, open **Settings > System > Music downloads** while parked and tap **Install downloader**. It needs the internet and no administrator password, and nothing has to be installed first. Brava downloads a standalone Python 3.12 (from [python-build-standalone](https://github.com/astral-sh/python-build-standalone), about 30 MB) into `downloader/python` in the app-data directory, then installs CSVMusic, FFmpeg and Deno with pip into a virtual environment beside it.

To set it up by hand instead, install Python 3.10 or newer, Git, FFmpeg and Deno, then create a virtual environment and install the tested CSVMusic version:


```sh
python3 -m venv brava-csvmusic
brava-csvmusic/bin/python -m pip install 'git+https://github.com/angall1/CSVMusic.git@877603adfd51a3972f4ffd0ace6ae3703126f3b9'
```

On Windows, use `python -m venv brava-csvmusic` and `brava-csvmusic\Scripts\python.exe -m pip install` with the same Git URL. Start Brava with `CSVMUSIC_PYTHON` set to the absolute path of that virtual environment's Python executable. FFmpeg and Deno must be on the app's PATH; Brava adds the Python executable's directory to PATH for yt-dlp.

While connected to Spotify, open a Spotify playlist in the library and select Download (this works while driving too). Brava retrieves its available track pages and sends titles, artists and durations to CSVMusic. When the download completes, the playlist is marked Downloaded; progress and partial failures are shown at the top of the library. Files are stored in the app-data directory under `offline-music`. CSVMusic searches YouTube Music, so matches may be incorrect or missing.

Brava runs CSVMusic through its own driver (`src/musicDownloadDriver.py`, written to `downloader/brava_download.py` when a download starts). It saves YouTube's own AAC audio as M4A without re-encoding it, downloads three songs at a time while the next songs are being looked up, and shows how many songs are saved so far. **Settings > System > Music downloads > Download quality** chooses Normal (about 130 kbps, 3.5 MB a song) or Data saver (about 48 kbps, 1.3 MB a song) for a slow phone hotspot; the choice applies from the next part of 50 songs.

Brava fetches the playlist from Spotify a page at a time and tries a page again (for up to about a minute) when Spotify is busy. Playlists of more than 50 songs are downloaded in parts of 50, one after another, into `part-001`, `part-002` and so on; the library shows which part is running and how many of its songs are saved, and the parts are joined in order when the last one finishes. A part that fails does not lose the songs of the others, so the result is a partial download. If three parts in a row save no songs (for example, YouTube is refusing requests), the download stops.

A download carries on where it left off. If the car is switched off (or Brava is closed) during a download, the next start picks it up again once there is a network, from the part it was on; finished parts, and the songs of the interrupted part that were already saved, are not downloaded again. If the network drops during a download, it waits for the network to come back and carries on with the songs of that part that were not saved. A cancelled download is not resumed.

A running download can be cancelled from the library, and stops by itself if CSVMusic produces no output for 10 minutes. Finished downloads that were not yet saved to the library are recovered on the next start. Removing a downloaded playlist also deletes its audio files; playlists you imported yourself are never deleted from disk.

## After the ignition has been off

The car's own music comes back with the same playlist, song, place in the song, shuffle and repeat. It is shown paused, or plays straight away if **Music on start** in Settings is set to Resume; if Spotify was what played last, that setting resumes Spotify instead. If the song has been deleted since, the one that was coming up is shown. A shuffled playlist is shuffled again, and of the songs added to the queue by hand only the next one is kept.

Each driver profile has its own, in `last-music.json` in the app-data directory (`src/lastMusicMain.ts`). It is saved every 15 seconds while playing and at each change, flushed to the disk so that it survives the power being cut.

## Playing and managing offline music

Previous restarts the current song after three seconds, otherwise goes back one. The player has a seek bar, shuffle and repeat (off, all, one). Title, artist, album and cover art are read from MP3 (ID3v2.3/2.4), M4A and FLAC tags; other files show their filename.

Playlists, albums and Liked Songs can be downloaded. Update downloads the whole collection again and replaces the old copy when it finishes; a partial result with fewer songs is kept alongside instead. Downloads made before this feature have no Spotify link, so download them again to enable Update. The Downloaded tab shows the space downloads use, and Clear downloads deletes them all.

If the car loses its internet connection while Spotify was playing a downloaded collection, Brava offers to play the offline copy. It never switches by itself.

This includes a hotspot that stays connected where the phone has no signal. While Spotify plays, or when a request fails or hangs, Brava checks whether Mapbox or Spotify answers at all (an empty request, with nothing about the driver). No answer for about half a minute counts as offline, so a short tunnel does not, and two answers five seconds apart count as back online. The offer, the library and the map share this answer (`src/lib/internet.ts`).
