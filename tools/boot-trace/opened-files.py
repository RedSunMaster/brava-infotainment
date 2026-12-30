#!/usr/bin/python3
"""On the car, as root: lists every file opened during the next seconds, in order, with the program that did: opened-files.py <seconds>
For choosing what deploy/kiosk/system/brava-preload reads. Uses the kernel's fanotify; nothing needs to be installed."""
import ctypes
import os
import select
import struct
import sys
import time

libc = ctypes.CDLL(None, use_errno=True)
fd = libc.fanotify_init(0x00000000 | 0x10 | 0x20, os.O_RDONLY | 0o2000000)  # notify only, no limits on queue and marks
for mount in ("/", "/home"):
    # FAN_MARK_ADD | FAN_MARK_FILESYSTEM, FAN_OPEN
    if libc.fanotify_mark(fd, 0x1 | 0x100, ctypes.c_uint64(0x20), -100, mount.encode()) < 0:
        sys.exit(f"{mount}: {os.strerror(ctypes.get_errno())}")
end, seen, me, began = time.monotonic() + float(sys.argv[1]), set(), os.getpid(), time.monotonic()
print("ready", file=sys.stderr, flush=True)
while time.monotonic() < end:
    if not select.select([fd], [], [], 0.2)[0]:
        continue
    data, at = os.read(fd, 65536), 0
    while at < len(data):
        size, _, _, _, _, file, pid = struct.unpack_from("<IBBHQii", data, at)
        at += size
        if file < 0:
            continue
        try:
            path = os.readlink(f"/proc/self/fd/{file}")
            bytes_ = os.fstat(file).st_size
            name = open(f"/proc/{pid}/comm").read().strip() if pid != me else ""
        except OSError:
            name = "?"
        os.close(file)
        if pid != me and (path, name) not in seen:
            seen.add((path, name))
            print(f"{time.monotonic() - began:.3f}\t{name}\t{bytes_}\t{path}")
