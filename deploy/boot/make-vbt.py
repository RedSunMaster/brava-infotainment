#!/usr/bin/python3
"""Writes a copy of the BIOS's list of displays (VBT) without the laptop panel this computer does not have: make-vbt.py <from> <to>

The graphics driver looks for that panel for half a second at every start, before anything can be drawn. The list is only accepted as it is in
this BIOS (0067); after a BIOS update this stops instead of guessing, and the driver then uses the BIOS's own list."""
import sys

data = bytearray(open(sys.argv[1], "rb").read())
# The first display: 08 00 = its number, 06 18 = "a DisplayPort panel built into the computer". 00 00 = nothing there.
assert data[:4] == b"$VBT" and data[376:380] == bytes.fromhex("08000618"), "not the list this was made for"
data[378:380] = b"\0\0"
open(sys.argv[2], "wb").write(data)
