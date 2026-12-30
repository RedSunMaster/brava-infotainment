"""Makes the files the car's start-up animation is played from, out of the Matrice pictures (needs Pillow, numpy and ffmpeg):

  python tools/make-boot-frames.py deploy/boot/plymouth .

- deploy/boot/plymouth/intro-0001..0062.png: the intro for Plymouth, turned the way the panel is mounted, cut to the part that is ever lit and
  without transparency, so that Plymouth copies each picture instead of blending two million pixels.
- deploy/boot/loop.bin.gz: the loop for deploy/boot/loop/brava-loop.c: the held picture, then for every frame only the pixels that differ."""
import glob
import gzip
import struct
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

BACK = np.array([10, 7, 5], np.float32)  # #0a0705
TOP, BOTTOM = 384, 1538  # the rows of the upright picture that are ever lit
FIRST, LAST = 14, 68  # the loop's frames that move; before and after them it is the held picture

source, repo = sys.argv[1:3]


def flat(path):
    a = np.asarray(Image.open(path).convert("RGBA")).astype(np.float32)
    alpha = a[..., 3:] / 255
    return np.clip(np.rint(a[..., :3] * alpha + BACK * (1 - alpha)), 0, 255).astype(np.uint8)


def save_small(rgb, path):
    """256 colours: a third of the size, and quicker to load during the boot. The commonest colours are kept exactly, so the dark ground meets
    the screen around the picture without an edge; the rest get the nearest of colours picked from all the different ones."""
    code = rgb.reshape(-1, 3).astype(np.uint32) @ np.array([65536, 256, 1], np.uint32)
    colours, inverse, times = np.unique(code, return_inverse=True, return_counts=True)
    colours = np.stack([colours >> 16, colours >> 8 & 255, colours & 255], 1).astype(np.uint8)
    keep = colours[np.argsort(-times)[:96]]
    side = int(np.ceil(np.sqrt(len(colours))))
    every = np.repeat(colours[-1:], side * side, 0)
    every[:len(colours)] = colours
    picked = Image.fromarray(every.reshape(side, side, 3)).quantize(256 - len(keep), method=Image.Quantize.MEDIANCUT, kmeans=4)
    extra = np.array(picked.getpalette()[:3 * (256 - len(keep))], np.uint8).reshape(-1, 3)
    palette = np.concatenate([keep, extra]).astype(np.int32)
    near = ((colours[:, None].astype(np.int32) - palette[None]) ** 2).sum(-1).argmin(1)
    small = Image.fromarray(near.astype(np.uint8)[inverse.reshape(-1)].reshape(rgb.shape[:2]))
    small.putpalette(palette.astype(np.uint8).reshape(-1).tolist())
    small.save(path, optimize=True)
    return np.abs(palette[near] - colours.astype(np.int32)).max()


with ThreadPoolExecutor(8) as pool:
    intro = list(pool.map(flat, sorted(glob.glob(source + "/portrait-*.png"))))
assert len(intro) == 62 and intro[0].shape == (1920, 1080, 3)


def save_turned(frame, name):
    assert np.abs(np.delete(frame, np.s_[TOP:BOTTOM], 0) - BACK).max() < 3
    worst = save_small(np.rot90(frame[TOP:BOTTOM], 3), f"{repo}/deploy/boot/plymouth/{name}.png")
    assert worst < 40, worst


with ThreadPoolExecutor(8) as pool:
    list(pool.map(save_turned, intro, [f"intro-{i:04d}" for i in range(1, len(intro) + 1)]))

held = intro[-1]

with tempfile.TemporaryDirectory() as folder:
    subprocess.run(["ffmpeg", "-v", "error", "-c:v", "libvpx-vp9", "-i", f"{repo}/src/assets/boot/matrice-loop.webm", "-pix_fmt", "rgba", folder + "/%04d.png"], check=True)
    loop = [flat(p) for p in sorted(glob.glob(folder + "/*.png"))][FIRST:LAST]


def bgrx(a):
    return np.concatenate([a[..., ::-1], np.full(a.shape[:-1] + (1,), 255, np.uint8)], -1).tobytes()


# "BLP1", width, height of the whole picture, first row and rows of the lit part, number of frames, frames per second; the lit part of the
# held picture; then per frame its number of runs and, per run, the first pixel and how many, followed by those pixels. All pixels BGRX.
rows = BOTTOM - TOP
out = [b"BLP1", struct.pack("<6I", 1080, 1920, TOP, rows, len(loop), 24), bgrx(held[TOP:BOTTOM])]
base = held[TOP:BOTTOM].astype(np.int16)
for frame in loop:
    lit = frame[TOP:BOTTOM]
    differs = (np.abs(lit.astype(np.int16) - base).max(-1) > 5).reshape(-1)
    at = np.flatnonzero(differs)
    # Runs a few pixels apart are joined: fewer of them is quicker than fewer pixels.
    starts = at[np.r_[True, np.diff(at) > 8]]
    ends = at[np.r_[np.diff(at) > 8, True]] + 1
    out.append(struct.pack("<I", len(starts)))
    pixels = lit.reshape(-1, 3)
    for a, b in zip(starts, ends):
        out.append(struct.pack("<2I", a, b - a) + bgrx(pixels[a:b]))
data = b"".join(out)
packed = gzip.compress(data, 9, mtime=0)
open(f"{repo}/deploy/boot/loop.bin.gz", "wb").write(packed)
print(f"loop {len(data) / 1e6:.1f} MB, packed {len(packed) / 1e6:.2f} MB")
