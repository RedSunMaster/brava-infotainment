#!/bin/sh
# build.sh <out.efi>: needs only gcc and binutils.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
O="$(mktemp)"
gcc -Os -Wall -Wextra -ffreestanding -fno-stack-protector -fpic -fshort-wchar -mno-red-zone -fcf-protection=none -fno-asynchronous-unwind-tables -c "$HERE/brava-splash.c" -o "$O"
objcopy -R .comment -R '.note*' -R .eh_frame "$O"
ld -m i386pep --subsystem 10 -e efi_main --image-base 0x400000 --dynamicbase --enable-reloc-section -s -o "$1" "$O"
rm "$O"
