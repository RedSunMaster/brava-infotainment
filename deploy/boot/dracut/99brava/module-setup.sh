#!/usr/bin/bash
# Trims the boot image to what the car uses. See ../brava.conf.
check() { return 0; }
depends() { return 0; }
install() {
    # Never without the image's own folder: the lines below would then hit the running system.
    [ -n "${initdir:-}" ] && [ -d "$initdir/usr/lib" ] || return 1
    # It sometimes waited for the graphics driver before mounting the disk (0.6 s, in about half of the starts). systemd waits for the disk.
    ln -sfn /dev/null "$initdir/etc/systemd/system/dracut-initqueue.service"
    find "$initdir/usr/lib/firmware/i915" -type f ! -name 'kbl_dmc_ver1_04*' ! -name 'brava-vbt*' -delete
    # The screen is a landscape one to the kernel, so the pictures for an upright one are never used there.
    rm -f "$initdir"/usr/share/plymouth/themes/brava/portrait-*.png
    return 0
}
