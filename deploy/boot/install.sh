#!/bin/bash
# Installs the FIAT Brava start-up on this computer (Fedora on the car's Intel NUC): the boot animation, a small boot image that shows it
# as early as possible. Run as the car's user, after ../kiosk/install.sh. Safe to run again, and safe to lose power in. What the car starts
# with now is not touched: the new one is tried at the next start and kept if the app comes up (see brava-boot-slots).
#   deploy/boot/install.sh            install
#   deploy/boot/install.sh --undo     the standard boot splash and the standard (large) boot image again
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
K="$(uname -r)"
CARD=/sys/kernel/debug/dri/0000:00:02.0
put() { sudo install -D -m "$1" "$2" "$3.new" && sudo sync "$3.new" && sudo mv -fT "$3.new" "$3" && sudo restorecon "$3"; }
W="$(mktemp -d)"
trap 'rm -r "$W"' EXIT

# The boot image of the kernel that is running now; the older kernels keep theirs. It is only tried at the next start, see brava-boot-slots.
NEW=/boot/brava-new.img
need() { grep -q "$1" "$W/list" || { echo "the new boot image has no $1: nothing was changed" >&2; sudo rm -f "$NEW"; exit 1; }; }
build() {
	sudo dracut --force --kver "$K" "$NEW"
	sudo lsinitrd "$NEW" >"$W/list"
	need '/i915\.ko'
	need 'usr/lib/systemd/systemd$'
	if [ "${1:-}" = small ]; then need 'themes/brava/intro-0062\.png'; need 'edid/brava\.bin'; fi
	sudo sync "$NEW"
	sudo mv -fT "$NEW" "/boot/initramfs-$K.img"
	sudo /usr/local/bin/brava-boot-slots try "$K"
}

put 755 "$HERE/brava-boot-slots" /usr/local/bin/brava-boot-slots
put 755 "$HERE/99-brava-esp.install" /etc/kernel/install.d/99-brava-esp.install

if [ "${1:-}" = "--undo" ]; then
	sudo rm -f /etc/dracut.conf.d/brava.conf /etc/modules-load.d/brava-i915.conf
	sudo rm -rf /usr/lib/dracut/modules.d/99brava
	echo 'add_drivers+=" i915 "' >"$W/i915.conf"
	put 644 "$W/i915.conf" /etc/dracut.conf.d/brava-i915.conf
	sudo plymouth-set-default-theme bgrt
	build
	echo "standard boot splash and boot image: tried at the next start"
	exit 0
fi

rpm -q plymouth-plugin-script >/dev/null 2>&1 || sudo dnf install -y plymouth-plugin-script

# 1. The animation.
T=/usr/share/plymouth/themes/brava
for f in "$HERE"/plymouth/brava.plymouth "$HERE"/plymouth/brava.script "$HERE"/plymouth/intro-*.png; do put 644 "$f" "$T/$(basename "$f")"; done
sudo find "$T" -name '*.png' ! -name 'intro-*' -delete      # pictures of an earlier design
sudo plymouth-set-default-theme brava

# 2. What the graphics driver is told about the panel and the BIOS. Kept from the first time: with these in use the driver shows the changed ones.
F=/usr/lib/firmware
if [ ! -e "$F/edid/brava.bin" ]; then
	sudo cat /sys/class/drm/card*-DP-1/edid >"$W/edid.orig"
	python3 "$HERE/make-edid.py" "$W/edid.orig" "$W/edid"
	put 644 "$W/edid" "$F/edid/brava.bin"
fi
if [ ! -e "$F/i915/brava-vbt.bin" ]; then
	sudo cat "$CARD/i915_vbt" >"$W/vbt.orig"
	python3 "$HERE/make-vbt.py" "$W/vbt.orig" "$W/vbt" && put 644 "$W/vbt" "$F/i915/brava-vbt.bin"
fi

# 3. The program that runs before the kernel and takes the Intel logo off the screen (needs gcc). Without it the kernel is started directly.
if sh "$HERE/efi/build.sh" "$W/splash.efi" && [ "$(head -c 2 "$W/splash.efi")" = MZ ]; then
	put 644 "$W/splash.efi" /usr/local/share/brava/splash.efi
fi

# 4. The boot image: small, with the graphics driver loaded first.
put 755 "$HERE/dracut/99brava/module-setup.sh" /usr/lib/dracut/modules.d/99brava/module-setup.sh
put 644 "$HERE/dracut/brava-i915-load.conf" /etc/modules-load.d/brava-i915.conf
put 644 "$HERE/dracut/brava.conf" /etc/dracut.conf.d/brava.conf
sudo rm -f /etc/dracut.conf.d/brava-i915.conf               # an earlier version of the same
build small
sync
