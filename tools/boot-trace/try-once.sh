#!/bin/bash
# On the car: the next start, and only that one, uses another boot image or other kernel arguments. A start that fails goes back to the
# normal one by itself: at once after a kernel panic, otherwise the next time the car is switched on.
#   try-once.sh [-i image] [-k loader-path] [extra kernel arguments...]
set -euo pipefail
LABEL="Brava Try"; T=/boot/efi/EFI/brava-test; IMAGE='\EFI\brava\initramfs.img'; LOADER='\EFI\brava\vmlinuz.efi'
while getopts i:k: o; do case $o in
	i) sudo mkdir -p $T; sudo cp "$OPTARG" $T/initramfs.img; sudo sync -f $T; sudo cmp "$OPTARG" $T/initramfs.img; IMAGE='\EFI\brava-test\initramfs.img' ;;
	k) LOADER="$OPTARG" ;;
	*) exit 2 ;;
esac; done
shift $((OPTIND - 1))
entries() { sudo efibootmgr | sed -n "s/^Boot\([0-9A-F]\{4\}\)\* $LABEL.*/\1/p"; }
first() { sudo efibootmgr | sed -n 's/^BootOrder: \([0-9A-F]*\).*/\1/p'; }
FIRST="$(first)"
for n in $(entries); do sudo efibootmgr -B -b "$n" >/dev/null; done
# Never from the arguments of an earlier try.
ARGS="$(sed 's/ initrd=[^ ]*//; s/ brava\.try=1.*//' /proc/cmdline) brava.try=1 panic=10 rd.timeout=30 rd.shell=0 rd.emergency=reboot $*"
# -C: not put in the boot order. The NUC adds it behind the normal one by itself after it has been used once; that does no harm.
sudo efibootmgr -C -d /dev/sda -p 1 -L "$LABEL" -l "$LOADER" -u "$ARGS initrd=$IMAGE" >/dev/null
[ "$(first)" = "$FIRST" ] && [ "$FIRST" != "$(entries | head -1)" ] || { echo "the normal start is no longer first: look at efibootmgr" >&2; exit 1; }
sudo efibootmgr -n "$(entries | head -1)" | grep ^BootNext
