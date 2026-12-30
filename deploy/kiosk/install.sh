#!/bin/bash
# Installs the kiosk files next to GNOME. Enables nothing: the car keeps booting into GNOME until test-boot.sh is used.
# Needs sway (sudo dnf install sway). Run as the brava user on the car.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

rpm -q sway >/dev/null 2>&1 || { echo "sway is not installed: sudo dnf install --setopt=install_weak_deps=False sway" >&2; exit 1; }

mkdir -p ~/.config/sway ~/.local/bin
cp "$HERE"/sway-kiosk.conf ~/.config/sway/brava-kiosk.conf
cp "$HERE"/brava-kiosk-app ~/.local/bin/brava-kiosk-app
chmod +x ~/.local/bin/brava-kiosk-app

# The car's power is cut with the ignition, so each file is written beside the old one, flushed, and only then takes its place.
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

# The boot must not wait for /boot and the EFI partition, or stop when a power cut has damaged one of them.
if ! grep -qE '[[:space:]]/boot(/efi)?[[:space:]].*nofail' /etc/fstab; then
	[ -e /etc/fstab.brava-orig ] || sudo cp -a /etc/fstab /etc/fstab.brava-orig
	sudo sed -E '/^[^#].*[[:space:]]\/boot(\/efi)?[[:space:]]/s/^([^[:space:]]+[[:space:]]+[^[:space:]]+[[:space:]]+[^[:space:]]+[[:space:]]+[^[:space:]]+)/\1,nofail/' /etc/fstab | sudo tee /etc/fstab.brava >/dev/null
	sudo findmnt --verify --tab-file /etc/fstab.brava >/dev/null && put 644 /etc/fstab.brava /etc/fstab
	sudo rm -f /etc/fstab.brava
fi
sudo systemctl daemon-reload
systemd-analyze verify "$S/brava-kiosk.target" || true
sync
sway -C -c ~/.config/sway/brava-kiosk.conf && echo "sway config is valid"
echo "Installed. Nothing is enabled; use test-boot.sh for a one-time kiosk boot."
