#!/bin/bash
# Installs the FIAT Brava start-up on this computer (Fedora on the car's Intel NUC): the boot animation, a small boot image that shows it
# as early as possible, and its copy on the EFI partition, which the car starts from. Run as the car's user, after ../kiosk/install.sh and
# before ../kiosk/set-default.sh. Safe to run again, and safe to lose power in: every file is whole on the disk before it takes the old
# one's name, and the boot image and kernel before these stay as .prev.
#   deploy/boot/install.sh            install
#   deploy/boot/install.sh --undo     the standard boot splash and the standard (large) boot image again
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
K="$(uname -r)"
CARD=/sys/kernel/debug/dri/0000:00:02.0
put() { sudo install -D -m "$1" "$2" "$3.new" && sudo sync "$3.new" && sudo mv -fT "$3.new" "$3" && sudo restorecon "$3"; }
W="$(mktemp -d)"
trap 'rm -r "$W"' EXIT

# The boot image of the kernel that is running now; the older kernels keep theirs, to fall back on.
build() {
	sudo dracut --force --kver "$K" "/boot/brava-new.img"
	# Never one without the disk's file system, the graphics driver or systemd.
	sudo lsinitrd "/boot/brava-new.img" >"$W/list"
	grep -q '/i915\.ko' "$W/list" && grep -q 'usr/lib/systemd/systemd$' "$W/list" && [ "$(sudo stat -c %s /boot/brava-new.img)" -gt 15000000 ]
	[ "${1:-}" != small ] || { grep -q 'themes/brava/intro-0062\.png' "$W/list" && grep -q 'edid/brava\.bin' "$W/list"; }
	sudo sync /boot/brava-new.img
	sudo mv -fT /boot/brava-new.img "/boot/initramfs-$K.img"
	sudo /usr/local/bin/brava-esp-sync
}

put 755 "$HERE/brava-esp-sync" /usr/local/bin/brava-esp-sync
put 755 "$HERE/99-brava-esp.install" /etc/kernel/install.d/99-brava-esp.install

if [ "${1:-}" = "--undo" ]; then
	sudo rm -f /etc/dracut.conf.d/brava.conf
	sudo plymouth-set-default-theme bgrt
	build
	echo "standard boot splash and boot image restored; the arguments of the boot entry can stay"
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

# 3. The boot image: small, with the graphics driver loaded first.
put 755 "$HERE/dracut/99brava/module-setup.sh" /usr/lib/dracut/modules.d/99brava/module-setup.sh
put 644 "$HERE/dracut/brava-i915-load.conf" /etc/modules-load.d/brava-i915.conf
put 644 "$HERE/dracut/brava.conf" /etc/dracut.conf.d/brava.conf
sudo rm -f /etc/dracut.conf.d/brava-i915.conf               # the same line is in brava.conf
build small

# 4. The program that runs before the kernel and takes the Intel logo off the screen (needs gcc). Without it set-default.sh starts the kernel itself.
ESP=/boot/efi/EFI/brava
if sh "$HERE/efi/build.sh" "$W/splash.efi" && [ "$(head -c 2 "$W/splash.efi")" = MZ ] && ! sudo cmp -s "$W/splash.efi" "$ESP/splash.efi"; then
	sudo cp "$W/splash.efi" "$ESP/splash.efi.new" && sudo sync -f "$ESP/splash.efi.new" && sudo cmp "$W/splash.efi" "$ESP/splash.efi.new" &&
		sudo mv -fT "$ESP/splash.efi.new" "$ESP/splash.efi" && sudo sync -f "$ESP"
fi

# 5. GRUB is only the way back, but should not stop the car at a menu either.
sudo sed -i -e 's/^GRUB_TIMEOUT=.*/GRUB_TIMEOUT=0/' /etc/default/grub
sync
echo "installed; ../kiosk/set-default.sh makes the car start with it"
