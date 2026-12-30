/* Carries the boot animation on from where Plymouth stops until the app's map is ready: the first program sway starts.
 *
 * It lies on top of everything, so sway's empty screen, the app's window coming up and its page being painted are never seen. When the app
 * says it is open (brava-open) it fades out. It shows the loop's pictures from loop.bin, made by tools/make-boot-frames.py.
 *
 *   $XDG_RUNTIME_DIR/brava-loop-up   there while this is on the screen (made once the first picture has been shown)
 *   $XDG_RUNTIME_DIR/brava-open      written by the app when its map can be seen
 *   $XDG_RUNTIME_DIR/brava-ready     written by the app when its own opening screen is up; an older app writes only this one
 *
 * As root, "brava-loop --panel loop.bin" is the part before that, for the second and a half in which sway is loading: it stops Plymouth and
 * then draws the same loop straight into Plymouth's last picture, which stays on the panel until sway sends its own. Both go by one clock
 * (BEGAN), so the change from one to the other falls between two pictures like any other.
 *
 * It can never trap the screen: it goes by itself OLD_APP_S after brava-ready, and GIVE_UP_S after it started, whatever happens. */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <drm/drm.h>
#include <drm/drm_mode.h>
#include <drm/i915_drm.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#include <wayland-client.h>
#include "layer-shell.h"

#define CYCLE 96 /* the whole loop, most of it at rest on the held picture */
#define FADE_S 0.9
#define OLD_APP_S 9.0
#define GIVE_UP_S 45.0
#define PANEL_S 12.0
#define INTRO_S 1.5
#define BEGAN "/run/brava-loop-began" /* when the loop began, in seconds since the computer started */
#define UP "/run/user/1000/brava-loop-up"
#define BACK 0xff0a0705u

struct buffer { struct wl_buffer *wl; uint32_t *px; bool busy, filled; };

static struct wl_compositor *compositor;
static struct wl_shm *shm;
static struct zwlr_layer_shell_v1 *shell;
static struct wl_surface *surface;
static struct buffer buffers[3];
static uint32_t width, height;
static bool configured, closed, waiting, shown;
static int64_t last = -1; /* the picture sent last */
static char up[256], opened[256], ready[256];

static const uint32_t *held, **frames;
static uint32_t pic_w, pic_h, top, rows, count, fps;

static double now(void) {
	struct timespec t;
	clock_gettime(CLOCK_MONOTONIC, &t);
	return t.tv_sec + t.tv_nsec / 1e9;
}

static bool load(const char *path) {
	struct stat st;
	int fd = open(path, O_RDONLY | O_CLOEXEC);
	if (fd < 0 || fstat(fd, &st) || st.st_size < 28) return false;
	const uint8_t *data = mmap(NULL, st.st_size, PROT_READ, MAP_PRIVATE | MAP_POPULATE, fd, 0), *end = data + st.st_size;
	close(fd);
	if (data == MAP_FAILED || memcmp(data, "BLP1", 4)) return false;
	const uint32_t *w = (const uint32_t *)data + 1;
	pic_w = w[0]; pic_h = w[1]; top = w[2]; rows = w[3]; count = w[4]; fps = w[5];
	if (!pic_w || pic_w > 8192 || rows > pic_h || pic_h > 8192 || top > pic_h - rows || !count || count > CYCLE || !fps) return false;
	size_t lit = (size_t)pic_w * rows;
	held = w + 6;
	const uint32_t *p = held + lit, *stop = (const uint32_t *)end;
	if (p > stop || !(frames = calloc(count, sizeof *frames))) return false;
	/* A file cut short by a power cut must not be read past its end. */
	for (uint32_t i = 0; i < count; i++) {
		if (p >= stop) return false;
		frames[i] = p;
		uint32_t runs = *p++;
		while (runs--) {
			if (stop - p < 2 || p[0] > lit || p[1] > lit - p[0] || (size_t)(stop - p - 2) < p[1]) return false;
			p += 2 + p[1];
		}
	}
	return true;
}

static void on_release(void *data, struct wl_buffer *wl) { (void)wl; ((struct buffer *)data)->busy = false; }
static const struct wl_buffer_listener buffer_listener = { on_release };

static bool make_buffers(void) {
	size_t size = (size_t)width * height * 4;
	int fd = memfd_create("brava-loop", MFD_CLOEXEC);
	if (fd < 0 || ftruncate(fd, size * 3)) return false;
	uint8_t *mem = mmap(NULL, size * 3, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
	if (mem == MAP_FAILED) return false;
	struct wl_shm_pool *pool = wl_shm_create_pool(shm, fd, size * 3);
	for (int i = 0; i < 3; i++) {
		buffers[i].px = (uint32_t *)(mem + size * i);
		buffers[i].wl = wl_shm_pool_create_buffer(pool, size * i, width, height, width * 4, WL_SHM_FORMAT_ARGB8888);
		wl_buffer_add_listener(buffers[i].wl, &buffer_listener, &buffers[i]);
	}
	wl_shm_pool_destroy(pool);
	close(fd);
	return true;
}

/* The picture sits in the middle, as in Plymouth. Anything that would fall outside a smaller screen is left out. */
static void put_row(uint32_t *px, uint32_t from, uint32_t n, const uint32_t *src) {
	int32_t dx = ((int32_t)width - (int32_t)pic_w) / 2, dy = ((int32_t)height - (int32_t)pic_h) / 2 + (int32_t)top;
	while (n) {
		uint32_t x = from % pic_w, y = from / pic_w, len = pic_w - x < n ? pic_w - x : n;
		int32_t sy = (int32_t)y + dy, sx = (int32_t)x + dx, a = sx < 0 ? -sx : 0, b = (int32_t)width - sx < (int32_t)len ? (int32_t)width - sx : (int32_t)len;
		if (sy >= 0 && sy < (int32_t)height && b > a) memcpy(px + (size_t)sy * width + sx + a, src + a, (size_t)(b - a) * 4);
		from += len; n -= len; src += len;
	}
}

static void paint(struct buffer *b, uint32_t frame, double alpha) {
	size_t all = (size_t)width * height;
	if (!b->filled) for (size_t i = 0; i < all; i++) b->px[i] = BACK;
	b->filled = alpha >= 1;
	put_row(b->px, 0, pic_w * rows, held);
	if (frame < count) {
		const uint32_t *p = frames[frame];
		for (uint32_t runs = *p++; runs--; p += 2 + p[1]) put_row(b->px, p[0], p[1], p + 2);
	}
	if (alpha < 1) {
		uint32_t a = (uint32_t)(alpha * 256);
		for (size_t i = 0; i < all; i++) {
			uint32_t v = b->px[i];
			b->px[i] = (((v & 0xff00ff) * a >> 8) & 0xff00ff) | (((v >> 8 & 0xff00ff) * a) & 0xff00ff00);
		}
	}
}

static void on_frame(void *data, struct wl_callback *cb, uint32_t t) {
	(void)data; (void)t;
	wl_callback_destroy(cb);
	waiting = false;
	if (!shown) {
		shown = true;
		int fd = open(up, O_WRONLY | O_CREAT | O_CLOEXEC, 0644);
		if (fd >= 0) close(fd);
		/* Until this file was there Plymouth's picture was sent instead of sway's (keep-panel-on.c). Once more, also if the loop is at rest:
		 * Plymouth is ended in a moment, and its picture must be off the panel by then. */
		last = -1;
	}
}
static const struct wl_callback_listener frame_listener = { on_frame };

static void on_configure(void *data, struct zwlr_layer_surface_v1 *layer, uint32_t serial, uint32_t w, uint32_t h) {
	(void)data;
	zwlr_layer_surface_v1_ack_configure(layer, serial);
	if (!configured && w && h) { width = w; height = h; configured = true; }
}
static void on_closed(void *data, struct zwlr_layer_surface_v1 *layer) { (void)data; (void)layer; closed = true; }
static const struct zwlr_layer_surface_v1_listener layer_listener = { on_configure, on_closed };

static void on_global(void *data, struct wl_registry *r, uint32_t name, const char *what, uint32_t version) {
	(void)data; (void)version;
	if (!strcmp(what, wl_compositor_interface.name)) compositor = wl_registry_bind(r, name, &wl_compositor_interface, 4);
	else if (!strcmp(what, wl_shm_interface.name)) shm = wl_registry_bind(r, name, &wl_shm_interface, 1);
	else if (!strcmp(what, zwlr_layer_shell_v1_interface.name)) shell = wl_registry_bind(r, name, &zwlr_layer_shell_v1_interface, 1);
}
static void on_gone(void *data, struct wl_registry *r, uint32_t name) { (void)data; (void)r; (void)name; }
static const struct wl_registry_listener registry_listener = { on_global, on_gone };

/* The panel is sent a compressed copy of the picture, which is only made again when the driver knows of a change. This says that somebody is
 * drawing in it: no copy from here on, until sway sends its first picture. (Plymouth's own drawing takes it back, so not before that ends.) */
static uint32_t drawn_in;
static void say_drawing(int card) {
	struct drm_i915_gem_set_domain d = { .handle = drawn_in, .read_domains = I915_GEM_DOMAIN_WC, .write_domain = I915_GEM_DOMAIN_WC };
	ioctl(card, DRM_IOCTL_I915_GEM_SET_DOMAIN, &d);
}

/* The picture Plymouth left on the panel, mapped to draw in; NULL if it is not one that can be drawn in just like that. The panel is mounted
 * on its side: its picture is pic_h wide and pic_w high. */
static uint32_t *panel_picture(int card, uint32_t *stride, uint32_t *crtc, uint32_t *fb) {
	uint32_t crtcs[16];
	struct drm_mode_card_res all = { .crtc_id_ptr = (uintptr_t)crtcs, .count_crtcs = 16 };
	if (ioctl(card, DRM_IOCTL_MODE_GETRESOURCES, &all)) return NULL;
	for (uint32_t i = 0; i < all.count_crtcs && i < 16; i++) {
		struct drm_mode_crtc c = { .crtc_id = crtcs[i] };
		if (ioctl(card, DRM_IOCTL_MODE_GETCRTC, &c) || !c.mode_valid || !c.fb_id) continue;
		struct drm_mode_fb_cmd2 f = { .fb_id = c.fb_id };
		if (ioctl(card, DRM_IOCTL_MODE_GETFB2, &f) || !f.handles[0]) continue;
		if (f.width != pic_h || f.height != pic_w || f.modifier[0] || f.offsets[0] || f.pixel_format != 0x34325258 /* XR24 */) continue;
		struct drm_mode_map_dumb m = { .handle = f.handles[0] };
		if (ioctl(card, DRM_IOCTL_MODE_MAP_DUMB, &m)) continue;
		void *px = mmap(NULL, (size_t)f.pitches[0] * f.height, PROT_READ | PROT_WRITE, MAP_SHARED, card, (off_t)m.offset);
		if (px == MAP_FAILED) continue;
		drawn_in = f.handles[0];
		*stride = f.pitches[0] / 4; *crtc = c.crtc_id; *fb = c.fb_id;
		return px;
	}
	return NULL;
}

/* The pictures are kept in ordinary memory and only the changed part of each line is copied: the panel's own memory is slow to pick at. */
static uint32_t *turned, *from_x, *to_x;
static void turn(uint32_t from, uint32_t n, const uint32_t *src) {
	for (; n--; from++, src++) {
		uint32_t line = from % pic_w, x = pic_h - 1 - top - from / pic_w;
		turned[(size_t)line * pic_h + x] = *src;
		if (x < from_x[line]) from_x[line] = x;
		if (x + 1 > to_x[line]) to_x[line] = x + 1;
	}
}
static void copy_lines(uint32_t *px, uint32_t stride) {
	for (uint32_t y = 0; y < pic_w; y++) {
		if (to_x[y] > from_x[y]) memcpy(px + (size_t)y * stride + from_x[y], turned + (size_t)y * pic_h + from_x[y], (size_t)(to_x[y] - from_x[y]) * 4);
		from_x[y] = pic_h; to_x[y] = 0;
	}
}

/* Whether the panel shows the held picture, on which Plymouth's intro ends: a few thousand of its pixels are compared. Plymouth's pictures
 * have fewer colours, so they are never quite the same. */
static bool at_rest(const uint32_t *px, uint32_t stride) {
	uint64_t off = 0, n = 0;
	for (uint32_t from = 0; from < pic_w * rows; from += 397) {
		if (held[from] == BACK) continue;
		uint32_t is = px[(size_t)(from % pic_w) * stride + pic_h - 1 - top - from / pic_w], want = held[from];
		for (int c = 0; c < 24; c += 8) off += (uint64_t)abs((int)(is >> c & 255) - (int)(want >> c & 255));
		n += 3;
	}
	return n && off * 10 < n * 3; /* the last few pictures: under 0.2 a colour; the one half a second before: 0.9 */
}

static int panel(const char *path) {
	bool good = load(path);
	/* Opened while Plymouth still owns the display: whoever opens it when nobody does becomes its owner, and sway could not start. */
	int card = open("/dev/dri/card1", O_RDWR | O_CLOEXEC);
	if (card < 0) card = open("/dev/dri/card0", O_RDWR | O_CLOEXEC);
	unlink(BEGAN);
	uint32_t stride = 0, crtc = 0, fb = 0, *px = good && card >= 0 ? panel_picture(card, &stride, &crtc, &fb) : NULL;
	/* The intro is played to its end, should the computer ever be quicker than that. */
	for (double t = now(); px && now() - t < INTRO_S && !at_rest(px, stride); ) usleep(15000);
	pid_t stop = fork();
	if (!stop) { execl("/usr/bin/plymouth", "plymouth", "deactivate", (char *)NULL); _exit(127); }
	if (stop > 0) waitpid(stop, NULL, 0);
	if (card < 0 || !good) return 0;
	/* Plymouth was not there after all, and opening it made this its owner. */
	ioctl(card, DRM_IOCTL_DROP_MASTER, 0);
	/* sway may start now. */
	if (fork()) return 0;

	turned = malloc((size_t)pic_w * pic_h * 4);
	from_x = malloc(pic_w * sizeof *from_x); to_x = calloc(pic_w, sizeof *to_x);
	if (!px || !turned || !from_x || !to_x) { fprintf(stderr, "brava-loop: the picture on the panel cannot be drawn in\n"); return 0; }
	for (size_t i = 0; i < (size_t)pic_w * pic_h; i++) turned[i] = BACK;
	for (uint32_t y = 0; y < pic_w; y++) from_x[y] = pic_h;
	turn(0, pic_w * rows, held);
	say_drawing(card);
	copy_lines(px, stride);

	double began = now();
	FILE *f = fopen(BEGAN ".new", "w");
	if (f) { fprintf(f, "%.4f\n", began); if (!fclose(f)) rename(BEGAN ".new", BEGAN); }
	uint32_t last = count;
	for (double t = began; t - began < PANEL_S; t = now()) {
		uint32_t step = (uint32_t)((t - began) * fps), frame = step % CYCLE < count ? step % CYCLE : count;
		struct drm_mode_crtc c = { .crtc_id = crtc };
		/* sway's own picture is on the panel. */
		if (!access(UP, F_OK) || ioctl(card, DRM_IOCTL_MODE_GETCRTC, &c) || c.fb_id != fb) break;
		if (frame != last) {
			if (last < count) {
				const uint32_t *p = frames[last];
				for (uint32_t runs = *p++; runs--; p += 2 + p[1]) turn(p[0], p[1], held + p[0]);
			}
			if (frame < count) {
				const uint32_t *p = frames[frame];
				for (uint32_t runs = *p++; runs--; p += 2 + p[1]) turn(p[0], p[1], p + 2);
			}
			say_drawing(card);
			copy_lines(px, stride);
			last = frame;
		}
		usleep(4000);
	}
	return 0;
}

/* The loop as it is running on the panel already, or from its beginning. */
static double loop_began(void) {
	double t = now(), began = 0;
	FILE *f = fopen(BEGAN, "r");
	if (f) { if (fscanf(f, "%lf", &began) != 1) began = 0; fclose(f); }
	return began > 0 && began <= t && t - began < PANEL_S ? began : t;
}

int main(int argc, char **argv) {
	if (argc == 3 && !strcmp(argv[1], "--panel")) return panel(argv[2]);
	const char *dir = getenv("XDG_RUNTIME_DIR");
	if (argc != 2 || !dir) { fprintf(stderr, "usage: brava-loop loop.bin\n"); return 2; }
	snprintf(up, sizeof up, "%s/brava-loop-up", dir);
	snprintf(opened, sizeof opened, "%s/brava-open", dir);
	snprintf(ready, sizeof ready, "%s/brava-ready", dir);
	unlink(up); unlink(opened); unlink(ready);
	if (!load(argv[1])) { fprintf(stderr, "brava-loop: cannot use %s\n", argv[1]); return 1; }

	struct wl_display *display = wl_display_connect(NULL);
	if (!display) { fprintf(stderr, "brava-loop: no compositor\n"); return 1; }
	struct wl_registry *registry = wl_display_get_registry(display);
	wl_registry_add_listener(registry, &registry_listener, NULL);
	wl_display_roundtrip(display);
	if (!compositor || !shm || !shell) { fprintf(stderr, "brava-loop: no layer shell\n"); return 1; }

	surface = wl_compositor_create_surface(compositor);
	struct zwlr_layer_surface_v1 *layer = zwlr_layer_shell_v1_get_layer_surface(shell, surface, NULL, ZWLR_LAYER_SHELL_V1_LAYER_OVERLAY, "brava-loop");
	zwlr_layer_surface_v1_add_listener(layer, &layer_listener, NULL);
	zwlr_layer_surface_v1_set_anchor(layer, 15);
	zwlr_layer_surface_v1_set_exclusive_zone(layer, -1);
	wl_surface_commit(surface);
	while (!configured && !closed && wl_display_dispatch(display) != -1) ;
	if (closed || !configured || !make_buffers()) return 1;

	double began = now(), loop = loop_began(), checked = 0, ready_at = 0, fade_at = 0;
	while (!closed) {
		double t = now();
		if (!fade_at && t - checked > 0.05) {
			checked = t;
			if (!ready_at && !access(ready, F_OK)) ready_at = t;
			if (!access(opened, F_OK) || (ready_at && t - ready_at > OLD_APP_S) || t - began > GIVE_UP_S) {
				fade_at = t;
				/* Taps are for the app from here on. */
				struct wl_region *none = wl_compositor_create_region(compositor);
				wl_surface_set_input_region(surface, none);
				wl_region_destroy(none);
			}
		}
		double alpha = fade_at ? 1 - (t - fade_at) / FADE_S : 1;
		if (alpha <= 0) break;
		int64_t step = (int64_t)((t - loop) * fps);
		uint32_t frame = step % CYCLE < count ? step % CYCLE : count;
		int64_t key = fade_at ? -2 : (int64_t)frame;
		struct buffer *b = NULL;
		for (int i = 0; i < 3 && !b; i++) if (!buffers[i].busy) b = &buffers[i];
		if (b && !waiting && (key == -2 || key != last)) {
			paint(b, frame, alpha);
			wl_surface_attach(surface, b->wl, 0, 0);
			if (last < 0 || fade_at) wl_surface_damage_buffer(surface, 0, 0, width, height);
			else wl_surface_damage_buffer(surface, 0, ((int32_t)height - (int32_t)pic_h) / 2 + (int32_t)top, width, rows);
			wl_callback_add_listener(wl_surface_frame(surface), &frame_listener, NULL);
			wl_surface_commit(surface);
			b->busy = waiting = true;
			last = key;
		}
		while (wl_display_prepare_read(display)) wl_display_dispatch_pending(display);
		wl_display_flush(display);
		struct pollfd p = { wl_display_get_fd(display), POLLIN, 0 };
		if (poll(&p, 1, fade_at ? 4 : 8) > 0) { if (wl_display_read_events(display) < 0) break; }
		else wl_display_cancel_read(display);
		if (wl_display_dispatch_pending(display) < 0) break;
	}
	unlink(up);
	return 0;
}
