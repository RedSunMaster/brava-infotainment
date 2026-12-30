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
# Only for computers that measure their boot in the TPM, which this one does not. It never runs, but made the kiosk wait for the network drives.
[ -L "$S/systemd-pcrphase.service" ] || sudo ln -s /dev/null "$S/systemd-pcrphase.service"
# Tried on another program first, so a bad build of it can never keep sway from starting. The set-user-ID bit is what allows a library to be
# loaded into a program with a file capability (see ld.so(8)); without the execute bits it cannot be run by itself.
SO="$(mktemp)"
if gcc -shared -fPIC -O2 -Wall -o "$SO" "$HERE/system/keep-panel-on.c" && [ -z "$(LD_PRELOAD="$SO" swaybg --version 2>&1 >/dev/null)" ]; then
	put 4644 "$SO" /usr/lib64/brava-keep-panel-on.so
fi
rm -f "$SO"
put 644 "$HERE/../boot/held.bgrx.gz" /usr/local/share/brava/held.bgrx.gz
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
