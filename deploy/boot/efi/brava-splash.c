/* The first of our own code to run when the car is switched on: paints the screen the animation's dark ground (#0a0705), which takes the Intel
 * logo off it about four seconds before Linux can, and then starts the kernel with this boot entry's own arguments. Built by ../install.sh; nothing
 * but the UEFI firmware is used. */
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef unsigned long long u64;
typedef void *handle;
#define EFI __attribute__((ms_abi))
typedef struct { u32 a; u16 b, c; u8 d[8]; } guid;
typedef struct { u64 signature; u32 revision, size, crc, reserved; } header;
typedef struct { u8 b, g, r, x; } pixel;
typedef struct { u32 version, width, height; } mode_info;
typedef struct { u32 max, mode; mode_info *info; } gop_mode;
typedef struct gop {
	void *query, *set;
	u64 (EFI *blt)(struct gop *, pixel *, u32 what, u64 sx, u64 sy, u64 dx, u64 dy, u64 w, u64 h, u64 delta);
	gop_mode *mode;
} gop;
typedef struct { u32 revision; handle parent; void *system; handle device; void *path, *reserved; u32 options_size; void *options; } loaded_image;
typedef struct {
	header h; void *f0[5];
	u64 (EFI *allocate)(u32 kind, u64 size, void **out);
	u64 (EFI *release)(void *);
	void *f1[9];
	u64 (EFI *protocol)(handle, guid *, void **out);
	void *f2[5];
	u64 (EFI *load)(u8 boot_policy, handle parent, void *path, void *source, u64 size, handle *out);
	u64 (EFI *start)(handle, u64 *, u16 **);
	void *f3[13];
	u64 (EFI *locate)(guid *, void *, void **out);
} boot_services;
typedef struct { header h; u16 *vendor; u32 revision; handle in_h; void *in; handle out_h; void *out; handle err_h; void *err; void *runtime; boot_services *boot; } system_table;

_Static_assert(__builtin_offsetof(boot_services, allocate) == 64 && __builtin_offsetof(boot_services, protocol) == 152 &&
	__builtin_offsetof(boot_services, load) == 200 && __builtin_offsetof(boot_services, start) == 208 &&
	__builtin_offsetof(boot_services, locate) == 320 && __builtin_offsetof(system_table, boot) == 96, "as in the UEFI specification");

static guid GOP = { 0x9042a9de, 0x23dc, 0x4a38, { 0x96, 0xfb, 0x7a, 0xde, 0xd0, 0x80, 0x51, 0x6a } };
static guid IMAGE = { 0x5b1b31a1, 0x9562, 0x11d2, { 0x8e, 0x3f, 0x00, 0xa0, 0xc9, 0x69, 0x72, 0x3b } };
static guid PATH = { 0x09576e91, 0x6d3f, 0x11d2, { 0x8e, 0x39, 0x00, 0xa0, 0xc9, 0x69, 0x72, 0x3b } };

/* The files' names are UTF-16. */
static const u16 KERNEL[] = u"vmlinuz.efi";

/* Starts the kernel in this program's own folder. Only comes back if that did not work; the firmware then goes on to the next boot entry. */
static u64 start(boot_services *bs, handle self, loaded_image *me) {
	u8 *disk, *path, *own = me->path;
	loaded_image *it;
	handle kernel;
	u64 n = 0, i, e, chars, folder = 0;
	u16 *name;
	/* This program's place on its disk: one piece of the kind "file path", 04 04. */
	if (!own || own[0] != 4 || own[1] != 4) return 1ull << 63 | 14;
	chars = ((own[2] | own[3] << 8) - 4) / 2;
	for (i = 0; i < chars; i++) if (((u16 *)(own + 4))[i] == '\\') folder = i + 1;
	if ((e = bs->protocol(me->device, &PATH, (void **)&disk))) return e;
	while (disk[n] != 0x7f) n += disk[n + 2] | disk[n + 3] << 8;
	u64 size = folder * 2 + sizeof KERNEL;
	if ((e = bs->allocate(2, n + 4 + size + 4, (void **)&path))) return e;
	for (i = 0; i < n; i++) path[i] = disk[i];
	path[n] = 4; path[n + 1] = 4; path[n + 2] = (u8)(4 + size); path[n + 3] = (u8)((4 + size) >> 8);
	name = (u16 *)(path + n + 4);
	for (i = 0; i < folder; i++) name[i] = ((u16 *)(own + 4))[i];
	for (i = 0; i < sizeof KERNEL / 2; i++) name[folder + i] = KERNEL[i];
	n += 4 + size;
	path[n] = 0x7f; path[n + 1] = 0xff; path[n + 2] = 4; path[n + 3] = 0; /* the end */
	e = bs->load(0, self, path, 0, 0, &kernel);
	bs->release(path);
	if (e) return e;
	if ((e = bs->protocol(kernel, &IMAGE, (void **)&it))) return e;
	it->options = me->options;
	it->options_size = me->options_size;
	return bs->start(kernel, 0, 0);
}

EFI u64 efi_main(handle self, system_table *st) {
	boot_services *bs = st->boot;
	loaded_image *me;
	gop *screen;
	u64 e;
	if (!bs->locate(&GOP, 0, (void **)&screen) && screen->mode && screen->mode->info) {
		pixel ground = { 0x05, 0x07, 0x0a, 0 };
		screen->blt(screen, &ground, 0, 0, 0, 0, 0, screen->mode->info->width, screen->mode->info->height, 0);
	}
	if ((e = bs->protocol(self, &IMAGE, (void **)&me))) return e;
	return start(bs, self, me);
}
