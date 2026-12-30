#!/bin/bash
# From the PC: restarts the car, waits only until it is back and the recorder has finished, then prints the record and the boot times.
#   tools/boot-trace/restart-and-read.sh [command to run on the car first]
set -u
OLD="$(ssh -o ConnectTimeout=10 car "{ ${1:-true}; } >&2 && cat /proc/sys/kernel/random/boot_id")" || { echo "not restarted: the first command failed" >&2; exit 1; }
ssh car 'sync; sudo systemd-run --quiet --on-active=1 systemctl reboot'
for _ in $(seq 30); do
	sleep 2
	ID="$(ssh -o ConnectTimeout=2 -o ServerAliveInterval=1 -o ServerAliveCountMax=2 -o BatchMode=yes car 'cat /proc/sys/kernel/random/boot_id' 2>/dev/null)"
	[ -n "$ID" ] && [ "$ID" != "$OLD" ] && break
done
[ -n "${ID:-}" ] && [ "$ID" != "$OLD" ] || { echo "the car did not come back in time" >&2; exit 1; }
ssh car "for i in \$(seq 30); do sudo grep -q $ID /var/log/brava-boot-trace.txt && break; sleep 1; done
sudo cat /var/log/brava-boot-trace.txt; systemd-analyze | head -1
echo \"opening screen painted at \$(date -d @\$(stat -c %.3Y /run/user/1000/brava-ready) +%s.%3N | awk -v b=\$(awk '/btime/{print \$2}' /proc/stat) '{printf \"%.1f\", \$1-b}') s\"
journalctl -b --no-pager -o short-monotonic -u brava-kiosk.service -u brava-splash-hold.service -u user@1000.service | grep -E 'Started|Finished|Starting|Failed' | cut -c1-120"
