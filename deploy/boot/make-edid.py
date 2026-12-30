#!/usr/bin/python3
"""Writes a copy of the panel's own description (EDID) that no longer offers 10 bits per colour: make-edid.py <from> <to>

The firmware lights the panel at 8 bits. The kernel picks the most the panel offers, 10, for some programs and not for others, and every
change between the two switches the panel off and on in the middle of the boot animation. Offered only 8, everybody agrees."""
import sys

data = bytearray(open(sys.argv[1], "rb").read())
assert data[:8] == bytes.fromhex("00ffffffffffff00") and len(data) >= 256, "not an EDID with an HDMI part"
assert all(sum(data[i:i + 128]) % 256 == 0 for i in range(0, len(data), 128)), "damaged EDID"
ext = data[128:256]
assert ext[0] == 2, "no CEA extension"
at, end, done = 4, ext[2], False
while at < end:  # the data blocks: 3 bits of kind, 5 of length
    kind, size = ext[at] >> 5, ext[at] & 31
    if kind == 3 and bytes(ext[at + 1:at + 4]) == b"\x03\x0c\x00" and size >= 6:  # HDMI's own block; its 6th byte lists the deep colours
        ext[at + 6] &= 0x87
        done = True
    at += size + 1
assert done, "no HDMI block that lists colour depths"
ext[127] = -sum(ext[:127]) % 256
data[128:256] = ext
open(sys.argv[2], "wb").write(data)
