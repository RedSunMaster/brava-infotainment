// Minimal tag reader for MP3 (ID3v2.3/2.4), FLAC and M4A. Reads only the metadata parts of a file.
export interface AudioTags { title?: string; artist?: string; album?: string; picture?: { mime: string; data: Uint8Array } }
export type ReadAt = (position: number, length: number) => Promise<Uint8Array>;

const MAX_BLOCK = 8 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8");
const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));
const be = (b: Uint8Array, at: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + (b[at + i] ?? 0); return v; };
const syncsafe = (b: Uint8Array, at: number) => ((b[at] & 127) << 21) | ((b[at + 1] & 127) << 14) | ((b[at + 2] & 127) << 7) | (b[at + 3] & 127);
const le32 = (b: Uint8Array, at: number) => ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16)) + (b[at + 3] ?? 0) * 16777216;

function id3Text(body: Uint8Array): string {
	const encoding = body[0];
	const data = body.subarray(1);
	const label = encoding === 1 ? (data[0] === 0xfe ? "utf-16be" : "utf-16le") : encoding === 2 ? "utf-16be" : encoding === 3 ? "utf-8" : "latin1";
	return new TextDecoder(label).decode(data).split("\0")[0].trim();
}

function id3Picture(body: Uint8Array): AudioTags["picture"] {
	const wide = body[0] === 1 || body[0] === 2;
	const mimeEnd = body.indexOf(0, 1);
	if (mimeEnd < 0) return undefined;
	let start = mimeEnd + 2; // Skip the terminator and the picture type.
	if (wide) { while (start + 1 < body.length && (body[start] || body[start + 1])) start += 2; start += 2; }
	else { while (start < body.length && body[start]) start++; start++; }
	return start < body.length ? { mime: ascii(body, 1, mimeEnd) || "image/jpeg", data: body.slice(start) } : undefined;
}

function parseId3(tag: Uint8Array, version: number): AudioTags {
	const tags: AudioTags = {};
	let at = 0;
	while (at + 10 <= tag.length) {
		const id = ascii(tag, at, at + 4);
		if (!/^[A-Z0-9]{4}$/.test(id)) break;
		const size = version === 4 ? syncsafe(tag, at + 4) : be(tag, at + 4, 4);
		if (size <= 0 || at + 10 + size > tag.length) break;
		const body = tag.subarray(at + 10, at + 10 + size);
		if (id === "TIT2") tags.title = id3Text(body);
		else if (id === "TPE1") tags.artist = id3Text(body);
		else if (id === "TALB") tags.album = id3Text(body);
		else if (id === "APIC" && !tags.picture) tags.picture = id3Picture(body);
		at += 10 + size;
	}
	return tags;
}

async function parseFlac(read: ReadAt): Promise<AudioTags> {
	const tags: AudioTags = {};
	let at = 4;
	for (let i = 0; i < 64; i++) {
		const head = await read(at, 4);
		if (head.length < 4) break;
		const type = head[0] & 127, size = be(head, 1, 3);
		if (type === 4 && size <= MAX_BLOCK) {
			const body = await read(at + 4, size);
			let p = 4 + le32(body, 0);
			const count = le32(body, p); p += 4;
			for (let c = 0; c < count && p + 4 <= body.length; c++) {
				const length = le32(body, p); p += 4;
				const [key, ...rest] = utf8.decode(body.subarray(p, p + length)).split("="); p += length;
				const name = key.toLowerCase(), value = rest.join("=").trim();
				if (value && (name === "title" || name === "artist" || name === "album")) tags[name] = value;
			}
		} else if (type === 6 && size <= MAX_BLOCK && !tags.picture) {
			const body = await read(at + 4, size);
			const mimeLength = be(body, 4, 4);
			const descriptionLength = be(body, 8 + mimeLength, 4);
			const lengthAt = 8 + mimeLength + 4 + descriptionLength + 16;
			tags.picture = { mime: ascii(body, 8, 8 + mimeLength) || "image/jpeg", data: body.slice(lengthAt + 4, lengthAt + 4 + be(body, lengthAt, 4)) };
		}
		if (head[0] & 128) break;
		at += 4 + size;
	}
	return tags;
}

function atoms(b: Uint8Array): { type: string; body: Uint8Array }[] {
	const found: { type: string; body: Uint8Array }[] = [];
	for (let at = 0; at + 8 <= b.length;) {
		const size = be(b, at, 4);
		if (size < 8 || at + size > b.length) break;
		found.push({ type: ascii(b, at + 4, at + 8), body: b.subarray(at + 8, at + size) });
		at += size;
	}
	return found;
}
const child = (b: Uint8Array | undefined, type: string) => b && atoms(b).find(a => a.type === type)?.body;

async function parseMp4(read: ReadAt): Promise<AudioTags> {
	const tags: AudioTags = {};
	let at = 0;
	for (let i = 0; i < 64; i++) {
		const head = await read(at, 16);
		if (head.length < 8) break;
		let size = be(head, 0, 4), header = 8;
		if (size === 1) { size = be(head, 8, 8); header = 16; }
		if (size < header) break;
		if (ascii(head, 4, 8) !== "moov") { at += size; continue; }
		if (size > MAX_BLOCK * 2) break;
		const meta = child(child(await read(at + header, size - header), "udta"), "meta");
		const list = child(meta?.subarray(4), "ilst");
		for (const item of list ? atoms(list) : []) {
			const data = child(item.body, "data");
			if (!data || data.length < 8) continue;
			const value = data.subarray(8);
			if (item.type === "©nam") tags.title = utf8.decode(value);
			else if (item.type === "©ART") tags.artist = utf8.decode(value);
			else if (item.type === "©alb") tags.album = utf8.decode(value);
			else if (item.type === "covr") tags.picture = { mime: be(data, 0, 4) === 14 ? "image/png" : "image/jpeg", data: value.slice() };
		}
		break;
	}
	return tags;
}

export async function readTags(read: ReadAt): Promise<AudioTags> {
	const head = await read(0, 12);
	if (ascii(head, 0, 3) === "ID3") {
		const size = syncsafe(head, 6);
		return size > 0 && size <= MAX_BLOCK ? parseId3(await read(10, size), head[3]) : {};
	}
	if (ascii(head, 0, 4) === "fLaC") return parseFlac(read);
	if (ascii(head, 4, 8) === "ftyp") return parseMp4(read);
	return {};
}
