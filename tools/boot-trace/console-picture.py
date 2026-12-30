#!/usr/bin/python3
"""On the car, as root: what the kernel's console has as its picture. The driver takes it over from the firmware (the Intel logo, or what
deploy/boot/efi painted over it) and shows it whenever no program owns the display. There is no /dev/fb0 in Fedora's kernel, so it is read
through the graphics driver. Prints the commonest colours; with a file name also writes the pixels (BGRX) there."""
import collections
import fcntl
import mmap
import os
import re
import struct
import sys

D = "/sys/kernel/debug/dri/0000:00:02.0"
listed = open(D + "/framebuffer").read()
found = re.search(r"framebuffer\[(\d+)\]:\n\s*allocated by = \[fbcon\]", listed)
if not found:
    sys.exit("the console has no picture of its own: " + " ".join(re.findall(r"allocated by = (.*)", listed)))
card = next(c for c in ("/dev/dri/card1", "/dev/dri/card0") if os.path.exists(c))
fd = os.open(card, os.O_RDWR)
ask = bytearray(struct.pack("<I", int(found[1])) + bytes(100))
fcntl.ioctl(fd, 0xC06864CE, ask)  # DRM_IOCTL_MODE_GETFB2
_, width, height = struct.unpack_from("<3I", ask)
handle, pitch = struct.unpack_from("<I", ask, 20)[0], struct.unpack_from("<I", ask, 36)[0]
where = bytearray(struct.pack("<IIQ", handle, 0, 0))
fcntl.ioctl(fd, 0xC0106464, where)  # DRM_IOCTL_I915_GEM_MMAP_GTT
pixels = mmap.mmap(fd, pitch * height, mmap.MAP_SHARED, mmap.PROT_READ, offset=struct.unpack_from("<Q", where, 8)[0])
rows = [pixels[y * pitch:y * pitch + width * 4] for y in range(0, height, 4)]
seen = collections.Counter(r[x:x + 3][::-1].hex() for r in rows for x in range(0, width * 4, 16))
print(f"console picture {width}x{height}:", ", ".join(f"#{c} {n * 100 / sum(seen.values()):.1f}%" for c, n in seen.most_common(4)))
if len(sys.argv) > 1:
    open(sys.argv[1], "wb").write(b"".join(pixels[y * pitch:y * pitch + width * 4] for y in range(height)))
