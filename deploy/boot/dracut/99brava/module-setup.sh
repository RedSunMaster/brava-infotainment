#!/usr/bin/bash
# Trims the boot image to what the car uses and makes the graphics driver quicker to load. See ../brava.conf.
# Only when brava.conf asks for it.
check() { return 255; }
depends() { return 0; }
install() {
    # Never without the image's own folder: the lines below would then hit the running system.
    [ -n "${initdir:-}" ] && [ -d "${initdir:?}/usr/lib" ] || return 1
    # It sometimes waited for the graphics driver before mounting the disk (0.6 s, in about half of the starts). systemd waits for the disk.
    ln -sfn /dev/null "${initdir:?}/etc/systemd/system/dracut-initqueue.service"
    find "${initdir:?}/usr/lib/firmware/i915" -type f ! -name 'kbl_dmc_ver1_04*' ! -name 'brava-vbt*' -delete
    # Only the intro is played before the real disk is there. (landscape and portrait: pictures of the animation as it was before.)
    find "${initdir:?}/usr/share/plymouth/themes/brava" -name '*.png' ! -name 'intro-*' -delete
    # The drivers are packed with xz, which is slow to unpack; the image is packed as a whole anyway. dracut runs depmod after this.
    find "${initdir:?}/usr/lib/modules" -name '*.ko.xz' -exec xz -d {} +
    return 0
}
