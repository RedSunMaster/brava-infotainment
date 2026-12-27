#!/bin/bash
# Updates the packaged app from git. The app calls this itself: --check for the status bar's "update available" icon,
# and a plain run when that icon is tapped. Also safe to run by hand.
#   update.sh --check  print "<current> <latest> <subject>" when a newer commit exists, nothing otherwise; fails when offline
#   update.sh          pull the newest commit, rebuild the packaged app and restart it
#   update.sh --force  rebuild and restart even if nothing is new
#   update.sh --restart  restart into a build that was installed while driving
#
# The car's power goes off with the ignition, so this can stop at any line. The rules that keep the car starting:
#   - A build is made in out/next, never in the folder the app runs from, and is flushed to the disk before it is used.
#   - out/brava-infotainment-linux-x64, the path everything starts the app by, is a link to out/builds/<build>. Changing which build it
#     names is one rename. out/previous names the build before it.
#   - A build carries BUILT_COMMIT (what it was made from) from the start, and STARTED_OK once the app has had its screen up. Without
#     STARTED_OK in time, this script or the kiosk wrapper (deploy/kiosk/brava-kiosk-app) goes back to out/previous.
#   - What is installed is read from BUILT_COMMIT, not from the checkout, so an update that did not finish is offered again.
set -uo pipefail

if [ -z "${BRAVA_UPDATE_COPY:-}" ]; then
	COPY="$(mktemp /tmp/brava-update.XXXXXX)" && cp "$0" "$COPY" || exit 1
	export BRAVA_UPDATE_COPY="$COPY" BRAVA_REPO="${BRAVA_REPO:-$(cd "$(dirname "$0")/../.." && pwd)}"
	exec bash "$COPY" "$@"
fi
trap 'rm -f "${BRAVA_UPDATE_COPY:?}"' EXIT

REPO="${BRAVA_REPO:?}"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/brava-update"
OUT="$REPO/out"
NAME=brava-infotainment-linux-x64
LIVE="$OUT/$NAME"
PREVIOUS="$OUT/previous"
NEXT="$OUT/next"
# The app leaves this file when the car is being driven during an update.
HOLD="${XDG_RUNTIME_DIR:-/tmp}/brava-update-hold"
WRAPPER="$HOME/.local/bin/brava-kiosk-app"
BRANCH="${BRAVA_BRANCH:-master}"
mkdir -p "$STATE"
log() { echo "$(date '+%F %T') $*" | tee -a "$STATE/update.log"; }

whole() { [ -x "$1/brava-infotainment" ] && [ -s "$1/resources/app.asar" ]; }

# The commit the installed build was made from, or nothing if that is not known.
built_commit() {
	whole "$LIVE" || return
	if [ -f "$LIVE/BUILT_COMMIT" ]; then cat "$LIVE/BUILT_COMMIT"; return; fi
	# Installed by the updater as it was before BUILT_COMMIT: it only wrote this line after a build that worked.
	local short; short="$(sed -n 's/.*now running \([0-9a-f]\{7,\}\).*/\1/p' "$STATE/update.log" 2>/dev/null | tail -1)"
	[ -n "$short" ] && git rev-parse -q --verify "$short^{commit}"
}

# Git leaves its lock files behind when the power goes off, and refuses to work until they are gone.
clear_stale_locks() { find "$(git rev-parse --absolute-git-dir)" -name '*.lock' -type f -mmin +5 -delete 2>/dev/null; }

if [ "${1:-}" = "--check" ]; then
	cd "$REPO" || exit 2
	clear_stale_locks
	git fetch -q origin "$BRANCH" 2>/dev/null || exit 2
	BUILT="$(built_commit)"; REMOTE=$(git rev-parse "origin/$BRANCH") || exit 2
	[ "$BUILT" != "$REMOTE" ] && echo "$([ -n "$BUILT" ] && echo "${BUILT:0:7}" || echo unknown) ${REMOTE:0:7} $(git log -1 --format=%s "origin/$BRANCH")"
	exit 0
fi

exec 9>"$STATE/lock"
flock -n 9 || { echo "another update is running"; exit 0; }
cd "$REPO" || exit 1

# Remembered so the app can show that this commit was tried and did not work.
fail() { log "$1"; echo "$REMOTE" >"$STATE/failed"; exit 1; }

# Makes link $1 name $2 in one step.
point() { rm -f "${1:?}.new"; ln -s "$2" "$1.new" && mv -fT "$1.new" "$1"; }

# Swaps the names of two things in one step (Linux's renameat2 with RENAME_EXCHANGE).
exchange() {
	python3 - "$1" "$2" 2>/dev/null <<'PY'
import ctypes, os, sys
AT_FDCWD, RENAME_EXCHANGE = -100, 2
a, b = (os.fsencode(path) for path in sys.argv[1:3])
sys.exit(1 if ctypes.CDLL(None).renameat2(AT_FDCWD, a, AT_FDCWD, b, ctypes.c_uint(RENAME_EXCHANGE)) else 0)
PY
}

# Removes every build except the installed one and the one before it.
tidy() {
	local name
	for name in $(ls "$OUT/builds"); do
		case "builds/$name" in "$(readlink "$LIVE")" | "$(readlink "$PREVIOUS")") ;; *) rm -rf "${OUT:?}/builds/${name:?}" ;; esac
	done
}

# Stops the app and has it started again from whatever $LIVE now names.
restart_app() {
	local kiosk app i
	# Units of earlier launches (named brava-app-*).
	systemctl --user stop 'brava-app*.service' brava-test.service >/dev/null 2>&1
	kiosk="$(pgrep -f 'sh .*/brava-kiosk-app$' | paste -sd,)"
	if [ -n "$kiosk" ]; then
		# The kiosk wrapper starts the app again by itself; starting another copy here would fight it.
		app="$(pgrep -P "$kiosk" -x brava-infotainm)" || return 0
		kill $app 2>/dev/null
		for i in $(seq 1 15); do kill -0 $app 2>/dev/null || return 0; sleep 1; done
		kill -9 $app 2>/dev/null
		return 0
	fi
	for i in $(seq 1 20); do pgrep -x brava-infotainm >/dev/null || break; [ "$i" -ge 10 ] && pkill -9 -x brava-infotainm; sleep 1; done
	# A fresh unit name each time, so a unit that is slow to go away can never block the start; errors are kept in the log.
	for i in 1 2 3 4 5; do
		systemd-run --user --quiet --collect --unit="brava-app-$(date +%s)" --working-directory="$LIVE" "$LIVE/brava-infotainment" >>"$STATE/update.log" 2>&1 && return 0
		log "start attempt $i failed"; sleep 2
	done
}

# Waits for the app to say its screen is up. A little longer than the kiosk wrapper gives it, so only one of the two steps in.
started() {
	local i
	for i in $(seq 1 "${BRAVA_START_WAIT:-150}"); do
		[ -e "$OUT/$BUILD/STARTED_OK" ] && return 0
		[ "$(readlink "$LIVE")" = "$BUILD" ] || return 1
		sleep 1
	done
	return 1
}

# Restarts the app into $BUILD, and goes back to the build before it if its screen does not come up. Ends the script.
run_new_build() {
	log "restarting app"
	restart_app
	if started; then
		log "now running ${REMOTE:0:7}"
		exit 0
	fi

	# The kiosk wrapper may already have gone back.
	if [ "$(readlink "$LIVE")" = "$BUILD" ] && whole "$PREVIOUS" && [ "$(readlink "$PREVIOUS")" != "$BUILD" ]; then
		point "$LIVE" "$(readlink "$PREVIOUS")"
		sync
		restart_app
	fi
	[ "$(readlink "$LIVE")" = "$BUILD" ] && fail "${REMOTE:0:7} did not start, and there is no earlier build to go back to"
	tidy
	fail "${REMOTE:0:7} did not start; went back to the previous build"
}

# A build that was installed while the car was being driven: only the restart is left. Needs no signal.
if [ "${1:-}" = "--restart" ]; then
	BUILD="$(readlink "$LIVE")"; REMOTE="$(built_commit)"
	[ -n "$BUILD" ] && [ -n "$REMOTE" ] || exit 1
	run_new_build
fi

clear_stale_locks
git fetch -q origin "$BRANCH" || { log "fetch failed (offline?)"; exit 1; }
BUILT="$(built_commit)"; REMOTE=$(git rev-parse "origin/$BRANCH") || exit 1
if [ "$BUILT" = "$REMOTE" ] && [ "${1:-}" != "--force" ]; then exit 0; fi

log "updating ${BUILT:0:7} -> ${REMOTE:0:7}"
rm -f "${STATE:?}/failed"
: >"$STATE/build.log"
# Local edits to tracked files (e.g. a hand-copied config) must not block the update.
git reset -q --hard "origin/$BRANCH" || fail "reset failed"

# The stamp is inside node_modules, which npm ci empties first, so it is only there after an install that finished.
DEPS="$(sha256sum package-lock.json | cut -d' ' -f1)"
if [ "${1:-}" = "--force" ] || [ "$(cat node_modules/.brava-installed 2>/dev/null)" != "$DEPS" ]; then
	log "installing dependencies"
	ONNXRUNTIME_NODE_INSTALL_CUDA=skip nice -n 10 npm ci --no-audit --no-fund >>"$STATE/build.log" 2>&1 || fail "npm ci failed, see $STATE/build.log"
	sync
	echo "$DEPS" >node_modules/.brava-installed
fi

log "building"
# Still there from a build that did not finish, which can also have left half-written caches.
[ -e "$NEXT" ] && rm -rf "${REPO:?}/out/next" "${REPO:?}/.webpack" "${REPO:?}/node_modules/.cache/webpack"
mkdir -p "$NEXT" "$OUT/builds"
tidy
# Electron Forge reads its outDir setting from this variable.
ELECTRON_FORGE_OUT_DIR="$NEXT" nice -n 10 npm run package >>"$STATE/build.log" 2>&1 || fail "build failed, see $STATE/build.log"
whole "$NEXT/$NAME" && [ -z "$(find "$NEXT/$NAME" -type f -size 0 \( -name '*.asar' -o -name '*.pak' -o -name '*.so*' -o -name '*.node' \))" ] || fail "the build is incomplete, see $STATE/build.log"
echo "$REMOTE" >"$NEXT/$NAME/BUILT_COMMIT"
# A power cut can empty the script in the checkout; the app then uses this one.
cp deploy/updater/update.sh "$NEXT/$NAME/update.sh"
BUILD="builds/${REMOTE:0:7}-$(date +%s)-$$"
mv -T "$NEXT/$NAME" "$OUT/$BUILD" || fail "could not put the build in place"
sync
rm -rf "${REPO:?}/out/next"

# The kiosk wrapper is a copy outside the checkout. It must know how to go back before there is a new build to go back from.
if [ -f "$WRAPPER" ] && ! cmp -s deploy/kiosk/brava-kiosk-app "$WRAPPER" && sh -n deploy/kiosk/brava-kiosk-app; then
	cp deploy/kiosk/brava-kiosk-app "$WRAPPER.new" && chmod +x "$WRAPPER.new" && sync && mv -f "$WRAPPER.new" "$WRAPPER"
fi

# An older updater, or a build made by hand, leaves a real folder at $LIVE. Move it in with the others and put a link in its place.
if [ -d "$LIVE" ] && [ ! -L "$LIVE" ]; then
	FIRST="original-$(date +%s)-$$"
	# From here on a build says itself what it was made from; this one has been running, so it is not on trial.
	[ -n "$BUILT" ] && [ ! -e "$LIVE/BUILT_COMMIT" ] && : >"$LIVE/STARTED_OK" && echo "$BUILT" >"$LIVE/BUILT_COMMIT"
	point "$PREVIOUS" "builds/$FIRST"
	ln -s "builds/$FIRST" "$OUT/builds/$FIRST"
	sync
	if ! exchange "$LIVE" "$OUT/builds/$FIRST"; then
		# Not one step: for a moment there is nothing at $LIVE, and the kiosk wrapper would use $PREVIOUS.
		rm -f "${OUT:?}/builds/${FIRST:?}"
		mv -T "$LIVE" "$OUT/builds/$FIRST" && ln -s "builds/$FIRST" "$LIVE"
	fi
	sync
	[ -L "$LIVE" ] || fail "could not move the installed build"
fi

# Keep the installed build to go back to, unless it never worked and there is a better one.
if whole "$LIVE" && { [ -e "$LIVE/STARTED_OK" ] || [ ! -e "$LIVE/BUILT_COMMIT" ] || ! whole "$PREVIOUS"; }; then point "$PREVIOUS" "$(readlink "$LIVE")"; fi
sync
point "$LIVE" "$BUILD" || fail "could not switch to the new build"
sync
tidy

if [ -e "$HOLD" ]; then
	log "the car is being driven; ${REMOTE:0:7} runs from the next restart"
	exit 0
fi

run_new_build
