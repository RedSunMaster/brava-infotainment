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

## The start: from the ignition to the map

What is on the panel, and which program draws it (seconds after Linux starts; before that the firmware needs 6 s after a restart and 9 s
from cold, and shows the Intel logo, which no file on the disk can change):

| When | What is seen | Drawn by |
| --- | --- | --- |
| before 0 | dark, the logo is gone | `splash.efi` (`deploy/boot/efi`), which then starts the kernel |
| 2.8 | the intro | Plymouth, in the boot image (`deploy/boot/plymouth`, `deploy/boot/dracut`) |
| 5.4 | its last frame, at rest | the same |
| about 6-7 | the loop | `brava-loop --panel`, straight into Plymouth's last picture, while sway loads (`brava-splash-hold.service`) |
| about 8 | the same loop, without a break | `brava-loop` as the first program in sway (`deploy/boot/loop`) |
| map ready | the loop fades out | the app writes `brava-open`; older builds only write `brava-ready` |

To install it all: `deploy/kiosk/install.sh`, then `deploy/boot/install.sh`, then restart. The app's own updater
only replaces the app and `brava-kiosk-app`; after a change to anything else here these have to be run by hand.

The car starts from one of two slots on the EFI partition, `EFI/brava` and `EFI/brava2`. A new kernel or boot image always goes into the one
that is not in use and is tried once; it is kept when the app's screen has come up (`brava-boot-good.service`), and otherwise the next start
is the old one again. `brava-boot-slots` shows them, `brava-boot-slots back` goes back by hand. A second boot
entry is no use as a way back: this firmware spoils every entry of the disk except the first in the order and the one started once.

Things that took a long time to find out:

- **Never let the display go without an owner for the console to fill.** The kernel keeps the firmware's picture and shows it (or a black
  text screen) as soon as nobody draws. Hence `fbcon=vc:2-6`, the dark picture from `splash.efi`, and Plymouth only being ended after sway has drawn.
- **Any change of the display's options turns the panel off and on.** The kernel, Plymouth and sway must agree on 8 bits per colour
  (`make-edid.py`), and sway must not touch "max bpc" (`keep-panel-on.c`). `WLR_DRM_NO_ATOMIC=1` leaves the screen black.
- **Whoever opens `/dev/dri/card1` when nobody owns the display becomes its owner**, and sway then cannot start.
- **Drawing in a picture that is on the panel already is not seen** until the driver is told (`say_drawing` in `brava-loop.c`).
- **There is no `/dev/fb0`** in Fedora's kernel; writing to it just makes a file.
- **The disk is what takes the time.** It needs 1 to 2 ms for each small read, so what is needed is read beforehand, in order
  (`brava-preload` and its lists; `tools/boot-trace/opened-files.py` shows what is opened).
- Restarting only the kiosk to measure something is misleading: the app dies with a crash dump of hundreds of megabytes, and old copies of it
  can stay behind. Restart the computer.

`brava-boot-slots` is tested against a pretend firmware by `tools/boot-trace/test-boot-slots.sh` (on Linux, as root; touches nothing real).
To try a change without risk: `tools/boot-trace/try-once.sh` on the car starts another boot image or other kernel arguments once only, and
`tools/boot-trace/restart-and-read.sh` on the PC restarts the car and prints what the panel showed, frame by frame.
`tools/boot-trace/brava-boot-trace.service` has to be installed for that; it is not part of a normal start.
