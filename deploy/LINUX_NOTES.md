# Notes for the Linux car computer

- **Emoji font.** Map pins for saved places, profile icons and the camera/hazard markers are emoji. Windows has an emoji
  font built in; a minimal Linux install often does not, and they show as empty boxes. Install one, for example
  `sudo apt install fonts-noto-color-emoji` (Debian/Ubuntu) or `sudo dnf install google-noto-emoji-color-fonts` (Fedora),
  then restart the app.
- **Spotify player.** See `SPOTIFY_PLAYER.md`.
- **Bluetooth speakers.** Brava reconnects the last speaker connected through its Bluetooth settings and retries while it is unavailable. On an existing setup with no saved choice, it can select an already connected trusted speaker or the only paired trusted speaker. If several are paired, connect the one you want in Settings > Bluetooth once. Disconnecting it in Brava disables automatic reconnection until it is connected again; switching Bluetooth off in Brava keeps it off across restarts. BlueZ and a working PipeWire/PulseAudio setup are still required.

## Globe clouds

`public/textures/earth-clouds.webp` is the cloud layer shown on the globe while the app starts. It is made by
`tools/make-cloud-overlay.mjs` from a snapshot of Live Cloud Maps (https://github.com/matteason/live-cloud-maps, CC0;
"Contains modified EUMETSAT data" must stay in the credits, which is in Settings > System). To refresh it with today's clouds:

```
curl -o clouds.jpg https://clouds.matteason.co.uk/images/4096x2048/clouds.jpg
node tools/make-cloud-overlay.mjs clouds.jpg
```

## City lights on the globe's night side

`public/textures/city-lights.webp` is made by `tools/make-city-lights.mjs` from a global "Earth at night" picture (Live Cloud Maps'
`earth-night.jpg`, https://clouds.matteason.co.uk/images/4096x2048/earth-night.jpg, NASA imagery). The tools live in `tools/`, not
`scripts/`, because everything in `scripts/` is run as a test.

## Updates and builds on the car

The app updates itself from git with `deploy/updater/update.sh` (the Update button, or by hand over SSH). The car's power goes off with
the ignition, so a build never touches the running one:

| Path in the checkout | What it is |
| --- | --- |
| `out/next/` | The build being made. Left over only if one was interrupted. |
| `out/builds/<commit>-<time>-<number>/` | Finished builds: the installed one and the one before it. |
| `out/brava-infotainment-linux-x64` | Link to the installed build. The kiosk, GNOME autostart and the updater all start the app by this path. |
| `out/previous` | Link to the build before it. |

A build holds `BUILT_COMMIT` (what it was made from) and, once the app has had its screen up for 10 seconds, `STARTED_OK`. A new build
without `STARTED_OK` after about two minutes, or one that crashes three times in a row in the kiosk, is swapped for `out/previous`.
Under GNOME only the updater does this, right after an update; nothing watches a later start.

- To go back by hand: `cd ~/brava-build/out && ln -s "$(readlink previous)" l && mv -T l brava-infotainment-linux-x64 && sync`, then
  restart the app.
- `npm run package` by hand still works: it puts a real folder at `out/brava-infotainment-linux-x64`, which the next update moves in with
  the others. Follow it with `sync`. The Update button can then show once, because nothing says which commit that build is.
- The log is `~/.local/state/brava-update/update.log`; the last build's output is `build.log` beside it.
- The updater replaces `~/.local/bin/brava-kiosk-app` when `deploy/kiosk/brava-kiosk-app` changes. The one already running stays the old
  one until the next start.
- The Update button works while driving. The build then uses at most two of the four threads, and the app is not restarted by itself: the
  button becomes "Restart to update", and the new build otherwise runs from the next start (`update.sh --restart` does the same by hand).
- Two or three builds are on the disk at a time, on top of `node_modules`.
