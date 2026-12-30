#!/bin/bash
# Makes the kiosk what the car starts, with the arguments the boot animation needs. Run on the car after install.sh and ../boot/install.sh.
# The working entry is only taken away once the new one is in front of it, so a power cut never leaves the car without one.
#   set-default.sh            make or renew the entry
#   set-default.sh --undo     take it away: the car then starts the next entry in the order
set -euo pipefail
LABEL="Brava Kiosk"
LOADER='\EFI\brava\vmlinuz.efi'
[ ! -e /boot/efi/EFI/brava/splash.efi ] || LOADER='\EFI\brava\splash.efi'

# drm.edid_firmware and i915.vbt_firmware: see ../boot/make-edid.py and make-vbt.py. loglevel=0 and the like keep text off the screen.
ROOT="$(findmnt -no UUID /)"
ARGS="root=UUID=$ROOT ro rootflags=subvol=root rhgb quiet splash loglevel=0 systemd.show_status=false rd.systemd.show_status=false"
ARGS="$ARGS vt.global_cursor_default=0 plymouth.use-simpledrm=0 systemd.unit=brava-kiosk.target"
# The kernel's text console only on terminals 2 to 6 (Ctrl+Alt+F2...). On the first, the kiosk's, it now and then came up over the animation.
ARGS="$ARGS fbcon=vc:2-6"
[ ! -e /usr/lib/firmware/edid/brava.bin ] || ARGS="$ARGS drm.edid_firmware=DP-1:edid/brava.bin"
[ ! -e /usr/lib/firmware/i915/brava-vbt.bin ] || ARGS="$ARGS i915.vbt_firmware=i915/brava-vbt.bin"

entries() { sudo efibootmgr | sed -n "s/^Boot\([0-9A-Fa-f]\{4\}\)\* $LABEL\t.*/\1/p"; }
order() { sudo efibootmgr | sed -n 's/^BootOrder: //p'; }
without() { tr ',' '\n' | grep -vxF "$1" | paste -sd, || true; }

OLD="$(entries)"
if [ "${1:-}" = "--undo" ]; then
	REST="$(order | without "${OLD:-none}")"
	[ -n "$REST" ] || { echo "there is nothing else to start: left as it is" >&2; exit 1; }
	sudo efibootmgr -o "$REST" | grep ^BootOrder
	for n in $OLD; do sudo efibootmgr -B -b "$n" >/dev/null; echo "removed Boot$n"; done
	exit 0
fi

sudo test -s "/boot/efi$(echo "$LOADER" | tr '\\' /)" && sudo test -s /boot/efi/EFI/brava/initramfs.img || { echo "the kernel or boot image is not on the EFI partition" >&2; exit 1; }
sudo efibootmgr -C -d /dev/sda -p 1 -L "$LABEL" -l "$LOADER" -u "$ARGS initrd=\\EFI\\brava\\initramfs.img" >/dev/null
NEW="$(comm -13 <(echo "$OLD" | sort) <(entries | sort))"
[ "$(echo "$NEW" | grep -c .)" = 1 ] || { echo "the new entry was not made: nothing changed" >&2; exit 1; }
REST="$(order | without "$OLD" | without "$NEW")"
sudo efibootmgr -o "$NEW${OLD:+,$(echo "$OLD" | paste -sd,)}${REST:+,$REST}" >/dev/null
order | grep -q "^$NEW" || { echo "the new entry is not first: the old one is still there" >&2; exit 1; }
for n in $OLD; do sudo efibootmgr -B -b "$n" >/dev/null; done
sudo efibootmgr | grep -E "^BootOrder|$LABEL" | cut -c1-120
