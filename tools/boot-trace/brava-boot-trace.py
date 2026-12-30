#!/usr/bin/python3
"""Records what is on the car's panel while it starts, to prove that the start-up picture has no cuts. For test boots only.

Every 25 ms it notes which program's picture the panel is showing (plymouthd, sway, or [fbcon], which is the picture the firmware left:
the Intel logo) and whether the output is on. It also keeps the kernel's own record of the output being switched off and on, and, with
--crc, a checksum of every frame the panel is sent, so a frozen or black stretch shows up as repeated checksums.

Installed by install.sh in this folder; the result is /var/log/brava-boot-trace.txt. Times are seconds since the kernel started."""
import os
import re
import subprocess
import sys
import threading
import time

D = "/sys/kernel/debug/dri/0000:00:02.0"
T = "/sys/kernel/tracing"
OUT = "/var/log/brava-boot-trace.txt"
UNTIL = 26  # seconds since the kernel started; the app's opening screen has gone by then
lines = []


def now():
    return time.clock_gettime(time.CLOCK_BOOTTIME)


def put(path, text):
    try:
        with open(path, "w") as f:
            f.write(text)
        return True
    except OSError as e:
        lines.append((now(), f"note: {path}: {e}"))
        return False


def crc():
    base = D + "/crtc-0/crc"
    while now() < end:
        try:
            put(base + "/control", "auto")
            last, since, count = None, 0, 0
            with open(base + "/data") as f:
                while now() < end:
                    parts = f.readline().split()
                    if len(parts) < 2:
                        break
                    value, t = parts[1], now()
                    if value != last:
                        if last is not None:
                            lines.append((since, f"crc {last} for {count} frames"))
                        last, since, count = value, t, 0
                    count += 1
            if last is not None:
                lines.append((since, f"crc {last} for {count} frames (stopped)"))
        except OSError:
            pass
        time.sleep(0.02)


end = max(UNTIL, now() + 5)
lines.append((now(), "trace started"))
put(T + "/trace_clock", "boot")
for event in ("intel_pipe_enable", "intel_pipe_disable"):
    put(f"{T}/events/i915/{event}/enable", "1")
if "--crc" in sys.argv:
    threading.Thread(target=crc, daemon=True).start()

seen = None
while now() < end:
    try:
        with open(D + "/state") as f:
            state = f.read()
        plane = re.search(r"^plane\[\d+\]: plane 1A\n(.*?)(?=^plane|^crtc)", state, re.S | re.M)
        owner = re.search(r"allocated by = (.*)", plane.group(1)) if plane else None
        active = re.search(r"^crtc\[\d+\]: pipe A\n.*?active=(\d)", state, re.S | re.M)
        shown = f"panel {'on' if active and active.group(1) == '1' else 'OFF'}, picture from {owner.group(1) if owner else 'NOTHING'}"
        if shown != seen:
            t = now()
            with open(D + "/i915_display_info") as f:
                bpp = re.search(r"dither=\w+, bpp=(\d+)", f.read())
            lines.append((t, f"{shown}, {bpp.group(1) if bpp else '?'} bits per pixel"))
            seen = shown
    except OSError:
        pass
    time.sleep(0.025)

for event in ("intel_pipe_enable", "intel_pipe_disable"):
    put(f"{T}/events/i915/{event}/enable", "0")
with open(T + "/trace") as f:
    for row in f:
        m = re.search(r"\s(\d+\.\d+): (intel_pipe_\w+): (.*)", row)
        if m:
            lines.append((float(m.group(1)), f"kernel {m.group(2)} {m.group(3)}"))
lines.sort()
boot = open("/proc/sys/kernel/random/boot_id").read().strip()
with open(OUT + ".new", "w") as f:
    f.write(f"boot {boot}\n{open('/proc/cmdline').read()}")
    f.writelines(f"{t:8.3f}  {text}\n" for t, text in lines)
    f.flush()
    os.fsync(f.fileno())
os.replace(OUT + ".new", OUT)
subprocess.run(["sync"], check=False)
