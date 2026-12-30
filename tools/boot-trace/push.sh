#!/bin/bash
# From the PC: copies deploy/kiosk and what it needs to the car and installs it. Does not restart anything.
cd "$(dirname "$0")/../.." && ssh car 'rm -rf ~/brava-boot-new && mkdir -p ~/brava-boot-new/boot' && scp -qr deploy/kiosk car:brava-boot-new/ && scp -q deploy/boot/held.bgrx.gz car:brava-boot-new/boot/ &&
	ssh car 'chmod +x ~/brava-boot-new/kiosk/*.sh; ~/brava-boot-new/kiosk/install.sh 2>&1 | grep -v "\[wlr\]\|create backend"'
