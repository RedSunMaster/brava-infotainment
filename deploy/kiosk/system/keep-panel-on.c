/* Loaded into sway (LD_PRELOAD in brava-kiosk.service). sway sets the display's "max bpc" option when it starts, and the kernel switches the
 * panel off and on whenever that option changes, even to a value that makes no difference: a cut in the middle of the boot animation. This
 * gives the option another name when sway looks for it, so sway takes it as not there and leaves it alone. Nothing else is changed. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

struct property { uint32_t id, flags; char name[32]; }; /* the start of libdrm's drmModePropertyRes */

struct property *drmModeGetProperty(int fd, uint32_t id) {
	static struct property *(*real)(int, uint32_t);
	if (!real) real = (struct property *(*)(int, uint32_t))dlsym(RTLD_NEXT, "drmModeGetProperty");
	struct property *p = real ? real(fd, id) : NULL;
	if (p && !strcmp(p->name, "max bpc")) p->name[0] = '-';
	return p;
}

/* Not for the programs sway starts. */
__attribute__((constructor)) static void only_here(void) { unsetenv("LD_PRELOAD"); }
