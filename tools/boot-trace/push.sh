#!/bin/bash
# From the PC: copies the boot files to ~/brava-boot-new on the car and installs the kiosk's part. Does not restart anything.
set -e
cd "$(dirname "$0")/../../deploy"
tar cz kiosk boot/loop boot/dracut boot/*.gz boot/*.py boot/*.sh boot/brava-boot-slots boot/99-brava-esp.install boot/efi boot/plymouth/brava.* boot/plymouth/intro-*.png 2>/dev/null |
	ssh car 'mkdir -p ~/brava-boot-new && tar xzm -C ~/brava-boot-new && chmod +x ~/brava-boot-new/*/*.sh && ~/brava-boot-new/kiosk/install.sh 2>&1 | grep -v "\[wlr\]\|create backend"'
