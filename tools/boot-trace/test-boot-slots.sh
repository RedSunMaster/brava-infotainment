#!/bin/bash
# Tests deploy/boot/brava-boot-slots against a pretend firmware and EFI partition. As root on Linux; touches nothing real.
#   sudo bash test-boot-slots.sh <path of brava-boot-slots>
set -u
export T="$(mktemp -d)" SCRIPT="$1"
export BRAVA_BOOT="$T/boot" BRAVA_EFI="$T/efi" BRAVA_RUN="$T/run" BRAVA_MODULES="$T/modules" BRAVA_CMDLINE="$T/cmdline"
# The firmware's memory: $T/nv/<number> holds "label<TAB>path", $T/order and $T/next the order and what is started once.
efibootmgr() {
	local label="" path="" make="" n=""
	[ $# -gt 0 ] || { [ ! -s "$T/next" ] || echo "BootNext: $(cat "$T/next")"; echo "BootOrder: $(cat "$T/order")"; for n in $(ls "$T/nv"); do echo "Boot$n* $(cat "$T/nv/$n")"; done; return 0; }
	while [ $# -gt 0 ]; do case "$1" in
		-C) make=1 ;; -L) label="$2"; shift ;; -l) path="$2"; shift ;; -d|-p|-u) shift ;;
		-o) echo "$2" >"$T/order"; shift ;; -n) echo "$2" >"$T/next"; shift ;; -N) rm -f "$T/next" ;;
		-B) rm -f "$T/nv/$3"; tr ',' '\n' <"$T/order" | grep -vx "$3" | paste -sd, >"$T/o"; mv "$T/o" "$T/order"; shift 2 ;;
	esac; shift; done
	[ -z "$make" ] || { n=0; while [ -e "$T/nv/$(printf %04X $n)" ]; do n=$((n + 1)); done; printf '%s\tHD(1,GPT)/%s' "$label" "$path" >"$T/nv/$(printf %04X $n)"; }
}
mountpoint() { true; }; lsblk() { echo sda; }; lsinitrd() { cat "$1"; }
findmnt() { case "$*" in *UUID*) echo uuid ;; *) echo /dev/sda1 ;; esac; }
export -f efibootmgr mountpoint lsblk lsinitrd findmnt
slots() { bash "$SCRIPT" "$@" >"$T/out" 2>&1; }
# A start: once if asked for, otherwise the first; the firmware spoils all others of the disk.
power_on() {
	local n first; first="$(cut -d, -f1 "$T/order")"; CUR="$first"; [ ! -s "$T/next" ] || CUR="$(cat "$T/next")"; rm -f "$T/next" "$T"/run/*
	for n in $(ls "$T/nv"); do [ "$n" = "$first" ] || [ "$n" = "$CUR" ] || sed -i 's/HD(.*/VenHw(99e2)/' "$T/nv/$n"; done
	tr ',' '\n' <"$T/order" | grep -qx "$CUR" || echo "$(cat "$T/order"),$CUR" >"$T/order"
	SLOT="$(sed -n 's/.*EFI\\\(brava2*\)\\.*/\1/p' "$T/nv/$CUR" 2>/dev/null)"; echo "initrd=\\EFI\\$SLOT\\initramfs.img" >"$T/cmdline"
}
kernel() { mkdir -p "$T/modules/$1"; echo "kernel $1" >"$T/boot/vmlinuz-$1"; printf 'usr/lib/systemd/systemd\nx/i915.ko\n%s\n' "$1" >"$T/boot/initramfs-$1.img"; }
fails=0
is() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: '$2', not '$3'"; sed 's/^/     /' "$T/out"; fails=$((fails + 1)); fi; }
fresh() { rm -rf "$T"/{boot,efi,run,modules,nv,next}; mkdir -p "$T"/{boot,efi/EFI,run,modules,nv}; printf 'Fedora\tHD(1,GPT)/\\EFI\\fedora\\shimx64.efi' >"$T/nv/0000"; echo 0000 >"$T/order"; echo quiet >"$T/cmdline"; kernel 7.1; }
in_slot() { sed 's/kernel //' "$T/efi/EFI/$1/vmlinuz.efi" 2>/dev/null; }

fresh; slots try; is "with no entry of ours a slot is filled" "$?" 0
power_on; is "and started" "$SLOT" brava; slots good; power_on; is "and kept once it works" "$SLOT" brava
slots try; is "the same again does nothing" "$(ls "$T/efi/EFI"; ls "$T"/next 2>/dev/null)" brava
kernel 7.2; slots try; is "a new kernel leaves the working one alone" "$(in_slot brava) $(in_slot brava2)" "7.1 7.2"
power_on; is "it is tried" "$SLOT" brava2; power_on; is "without a sign of life the old one is started" "$SLOT" brava
slots try 7.2; power_on; slots good; power_on; is "with one it is kept" "$SLOT" brava2
slots back; power_on; is "back" "$SLOT" brava; slots good; power_on; is "back is kept" "$SLOT" brava
slots back; power_on; kernel 7.3; slots try; slots good; power_on; is "a slot filled again during its trial is not kept untried" "$SLOT $(in_slot brava2)" "brava2 7.3"
power_on; is "and the old one is still there" "$SLOT" brava
slots try 7.3; rm -r "$T/modules/7.3"; power_on; slots good; slots back; slots back; is "both slots known" "$?" 0
fresh; slots try; power_on; slots good; kernel 7.2; slots try; power_on; slots good; rm -r "$T/modules/7.1"; slots back; is "not back to a kernel that was removed" "$?" 1
for n in $(ls "$T/nv"); do sed -i 's/HD(.*/VenHw(99e2)/' "$T/nv/$n"; done; echo quiet >"$T/cmdline"; mkdir -p "$T/modules/7.1"
slots back; is "entries spoiled: back makes one" "$?" 0; power_on; is "and it starts" "${SLOT:0:5}" brava
fresh; slots try; power_on; slots good; for n in $(ls "$T/nv"); do sed -i 's/HD(.*/VenHw(99e2)/' "$T/nv/$n"; done
kernel 7.2; slots try; is "entries spoiled: a new kernel still gets in, beside the running one" "$? $(in_slot brava) $(in_slot brava2)" "0 7.1 7.2"
is "no spoiled entries of ours are left" "$(grep -l 'Kiosk.VenHw' "$T"/nv/* | wc -l)" 0
fresh; echo broken >"$T/boot/initramfs-7.1.img"; slots try; is "a damaged image is refused" "$? $(ls "$T/efi/EFI")" "1 "
rm -rf "${T:?}"; echo "$fails failed"; [ "$fails" = 0 ]
