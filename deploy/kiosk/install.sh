#!/bin/bash
# Installs the kiosk: sway with only the app, and the boot animation that leads up to it. GNOME stays, but is not started. Which start is used is
# decided by the boot entry (../boot/install.sh). Needs sway (sudo dnf install sway). Run as the brava user on the car.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

rpm -q sway >/dev/null 2>&1 || { echo "sway is not installed: sudo dnf install --setopt=install_weak_deps=False sway" >&2; exit 1; }

# The car's power is cut with the ignition, so each file is written beside the old one, flushed, and only then takes its place.
mine() { install -D -m "$1" "$2" "$3.new" && sync "$3.new" && mv -fT "$3.new" "$3"; }
mine 644 "$HERE/sway-kiosk.conf" ~/.config/sway/brava-kiosk.conf
mine 755 "$HERE/brava-kiosk-app" ~/.local/bin/brava-kiosk-app
put() { sudo install -D -m "$1" "$2" "$3.new" && sudo sync "$3.new" && sudo mv -fT "$3.new" "$3" && sudo restorecon "$3"; }
S=/etc/systemd/system
for f in brava-kiosk.service brava-kiosk.target; do put 644 "$HERE/$f" "$S/$f"; done
for f in "$HERE"/system/*.service; do put 644 "$f" "$S/$(basename "$f")"; done
for f in brava-preload brava-splash-release; do put 755 "$HERE/system/$f" "/usr/local/bin/$f"; done
for f in preload-screen.list preload-app.list; do put 644 "$HERE/system/$f" "/usr/local/share/brava/$f"; done
# Only for computers that measure their boot in the TPM, which this one does not. It never runs, but made the kiosk wait for the network drives.
[ -L "$S/systemd-pcrphase.service" ] || sudo ln -s /dev/null "$S/systemd-pcrphase.service"
# Tried on another program first, so a bad build of it can never keep sway from starting. The set-user-ID bit is what allows a library to be
# loaded into a program with a file capability (see ld.so(8)); without the execute bits it cannot be run by itself.
SO="$(mktemp)"
if gcc -shared -fPIC -O2 -Wall -o "$SO" "$HERE/system/keep-panel-on.c" && [ -z "$(LD_PRELOAD="$SO" swaybg --version 2>&1 >/dev/null)" ]; then
	put 4644 "$SO" /usr/lib64/brava-keep-panel-on.so
fi
rm -f "$SO"
# The player that carries the animation on (needs gcc, wayland-devel and wayland-protocols-devel).
B="$(mktemp -d)"
XML="$HERE/../boot/loop/wlr-layer-shell-unstable-v1.xml" XDG=/usr/share/wayland-protocols/stable/xdg-shell/xdg-shell.xml
if wayland-scanner client-header "$XML" "$B/layer-shell.h" && wayland-scanner private-code "$XML" "$B/layer-shell.c" &&
	wayland-scanner private-code "$XDG" "$B/xdg-shell.c" &&
	gcc -O3 -Wall -I"$B" -o "$B/brava-loop" "$HERE/../boot/loop/brava-loop.c" "$B/layer-shell.c" "$B/xdg-shell.c" -lwayland-client; then
	zcat "$HERE/../boot/loop.bin.gz" >"$B/loop.bin"
	put 644 "$B/loop.bin" /usr/local/share/brava/loop.bin
	put 755 "$B/brava-loop" /usr/local/bin/brava-loop
else
	echo "The animation player could not be built: the app's own opening screen is shown instead." >&2
fi
rm -r "$B"
put 644 "$HERE/system/user-slice.conf" "$S/user.slice.d/brava.conf"
for u in plymouth-quit plymouth-quit-wait; do put 644 "$HERE/system/plymouth-quit.conf" "$S/$u.service.d/brava.conf"; done

# /boot and the EFI partition: the start must not wait for them, or stop when a power cut has damaged one of them. /home, which is on the same
# disk as the system, is mounted together with it; otherwise everything waits more than a second for that disk to be announced once more.
option() { # <mount point> <option>: adds it to that line of $W, unless it is there
	awk -v at="$1" -v add="$2" '!/^[[:space:]]*#/ && $2 == at && ("," $4 ",") !~ ("," add ",") { $4 = $4 "," add } { print }' "$W" >"$W.next" && mv "$W.next" "$W"
}
W="$(mktemp)"
cat /etc/fstab >"$W"
option /boot nofail
option /boot/efi nofail
[ "$(findmnt -no SOURCE / | sed 's/\[.*//')" != "$(findmnt -no SOURCE /home | sed 's/\[.*//')" ] || option /home x-initrd.mount
if ! cmp -s "$W" /etc/fstab && sudo findmnt --verify --tab-file "$W" >/dev/null; then
	[ -e /etc/fstab.brava-orig ] || sudo cp -a /etc/fstab /etc/fstab.brava-orig
	put 644 "$W" /etc/fstab
fi
rm -f "$W"
sudo systemctl daemon-reload
systemd-analyze verify "$S/brava-kiosk.target" || true
sync
sway -C -c ~/.config/sway/brava-kiosk.conf && echo "sway config is valid"
echo "Installed: used from the next start on."
