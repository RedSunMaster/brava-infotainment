// The app icons, drawn like the boot splash (amber dot matrix): node webapp/make-icons.js
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const B = ["XXXX.", "X...X", "X...X", "X...X", "XXXX.", "X...X", "X...X", "X...X", "XXXX."];
const BG = [11, 8, 5], LIT = [255, 160, 50], CORE = [255, 226, 150], DIM = [112, 62, 18], GLOW = [255, 130, 20];

function png(size, pixels) {
	const crc = (data) => {
		let c = ~0;
		for (const byte of data) { c ^= byte; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
		return ~c >>> 0;
	};
	const chunk = (type, data) => {
		const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crc(body), body.length + 4);
		return out;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(size, 0);
	header.writeUInt32BE(size, 4);
	header.set([8, 2, 0, 0, 0], 8);
	const rows = Buffer.alloc(size * (size * 3 + 1));
	for (let y = 0; y < size; y++) pixels.copy(rows, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** `scale` shrinks the artwork towards the middle, for icons the phone crops to its own shape. */
function icon(size, scale) {
	const pixels = Buffer.alloc(size * size * 3);
	for (let i = 0; i < size * size; i++) pixels.set(BG, i * 3);
	const unit = size * scale, mid = size / 2, step = unit * 0.066;
	// A disc with a soft edge, or with `fade`, a glow that dies away to nothing at the radius.
	const dot = (cx, cy, r, colour, strength = 1, fade = false) => {
		for (let y = Math.max(0, Math.floor(cy - r - 1)); y <= Math.min(size - 1, Math.ceil(cy + r + 1)); y++) {
			for (let x = Math.max(0, Math.floor(cx - r - 1)); x <= Math.min(size - 1, Math.ceil(cx + r + 1)); x++) {
				const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
				const a = strength * (fade ? Math.max(0, 1 - d / r) ** 2 : Math.min(1, Math.max(0, r - d + 0.5)));
				const at = (y * size + x) * 3;
				for (let k = 0; k < 3; k++) pixels[at + k] = Math.round(pixels[at + k] * (1 - a) + colour[k] * a);
			}
		}
	};
	for (let i = 0; i < 48; i++) {
		const a = (i * Math.PI * 2) / 48;
		dot(mid + Math.sin(a) * unit * 0.44, mid - Math.cos(a) * unit * 0.44, unit * 0.014, i % 4 === 0 ? LIT : DIM);
	}
	const points = B.flatMap((row, r) => [...row].flatMap((v, c) => (v === "X" ? [[mid + (c - 2) * step, mid + (r - 4) * step]] : [])));
	for (const [x, y] of points) dot(x, y, step * 1.3, GLOW, 0.35, true);
	for (const [x, y] of points) { dot(x, y, step * 0.4, LIT); dot(x, y, step * 0.2, CORE); }
	return png(size, pixels);
}

for (const [name, size, scale] of [["icon-192.png", 192, 1], ["icon-512.png", 512, 1], ["icon-maskable-512.png", 512, 0.82], ["apple-touch-icon.png", 180, 0.94], ["favicon.png", 48, 1]]) {
	fs.writeFileSync(path.join(__dirname, "static", name), icon(size, scale));
}
