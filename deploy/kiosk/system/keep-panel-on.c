/* Loaded into sway (LD_PRELOAD in brava-kiosk.service), so that taking the display over from the boot animation cannot be seen. Two things:
 *
 * 1. sway sets the display's "max bpc" option when it starts, and the kernel switches the panel off and on whenever that option changes, even
 *    to a value that makes no difference. The option is given another name when sway looks for it, so sway takes it as not there.
 * 2. The first pictures sway draws are empty, because no program has had time to draw anything. Until brava-loop has (it makes
 *    $XDG_RUNTIME_DIR/brava-loop-up), and for HOLD_S at most, the picture that is on the panel already is sent instead of sway's. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#define HOLD_S 3

/* The starts of libdrm's drmModePropertyRes, drmModePlaneRes and drmModePlane. */
struct property { uint32_t id, flags; char name[32]; };
struct planes { uint32_t count; uint32_t *ids; };
struct plane { uint32_t count_formats; uint32_t *formats; uint32_t id, crtc, fb; };

static uint32_t fb_property, held_plane, held_fb;
static int done; /* sway's own pictures from here on */
static struct timespec since;

#define REAL(ret, name, ...) \
	static ret (*real)(__VA_ARGS__); \
	if (!real) real = (ret (*)(__VA_ARGS__))dlsym(RTLD_NEXT, name)

/* What the panel shows now, before sway has sent anything. */
static void find_held(int fd) {
	struct planes *(*get_all)(int) = (struct planes *(*)(int))dlsym(RTLD_DEFAULT, "drmModeGetPlaneResources");
	struct plane *(*get)(int, uint32_t) = (struct plane *(*)(int, uint32_t))dlsym(RTLD_DEFAULT, "drmModeGetPlane");
	void (*free_all)(struct planes *) = (void (*)(struct planes *))dlsym(RTLD_DEFAULT, "drmModeFreePlaneResources");
	void (*free_one)(struct plane *) = (void (*)(struct plane *))dlsym(RTLD_DEFAULT, "drmModeFreePlane");
	struct planes *all = get_all && get && free_all && free_one ? get_all(fd) : NULL;
	for (uint32_t i = 0; all && i < all->count && !held_fb; i++) {
		struct plane *p = get(fd, all->ids[i]);
		if (!p) continue;
		if (p->crtc && p->fb) { held_plane = p->id; held_fb = p->fb; }
		free_one(p);
	}
	if (all) free_all(all);
	if (!held_fb) done = 1;
	clock_gettime(CLOCK_MONOTONIC, &since);
}

static int holding(void) {
	if (done || !held_fb) return 0;
	struct timespec t;
	char path[256];
	const char *dir = getenv("XDG_RUNTIME_DIR");
	clock_gettime(CLOCK_MONOTONIC, &t);
	snprintf(path, sizeof path, "%s/brava-loop-up", dir ? dir : "/run/user/1000");
	if (t.tv_sec - since.tv_sec >= HOLD_S || !access(path, F_OK)) done = 1;
	return !done;
}

struct property *drmModeGetProperty(int fd, uint32_t id) {
	REAL(struct property *, "drmModeGetProperty", int, uint32_t);
	struct property *p = real ? real(fd, id) : NULL;
	if (p && !strcmp(p->name, "max bpc")) p->name[0] = '-';
	if (p && !strcmp(p->name, "FB_ID")) {
		fb_property = p->id;
		if (!done && !held_fb) find_held(fd);
	}
	return p;
}

int drmModeAtomicAddProperty(void *request, uint32_t object, uint32_t property, uint64_t value) {
	REAL(int, "drmModeAtomicAddProperty", void *, uint32_t, uint32_t, uint64_t);
	if (value && property == fb_property && object == held_plane && holding()) value = held_fb;
	return real ? real(request, object, property, value) : -1;
}

/* Not for the programs sway starts. */
__attribute__((constructor)) static void only_here(void) { unsetenv("LD_PRELOAD"); }
