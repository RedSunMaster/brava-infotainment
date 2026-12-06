/**
 * u-blox binary messages, just enough to give the GPS receiver back what it forgets when the car is switched off:
 * its satellite database (almanac and ephemeris), the time and roughly where it is. With those it starts warm instead of
 * searching the whole sky, which matters most when the signal is weak.
 */

const SYNC1 = 0xb5;
const SYNC2 = 0x62;
const CLASS_MGA = 0x13;
const ID_MGA_DBD = 0x80;
const ID_MGA_INI = 0x40;

export function checksum(bytes: Uint8Array): [number, number] {
	let a = 0, b = 0;
	for (const x of bytes) { a = (a + x) & 0xff; b = (b + a) & 0xff; }
	return [a, b];
}

/** A complete UBX frame: sync, class, id, length, payload, checksum. */
export function ubxFrame(cls: number, id: number, payload: Uint8Array = new Uint8Array(0)): Buffer {
	const body = Buffer.alloc(4 + payload.length);
	body[0] = cls; body[1] = id; body.writeUInt16LE(payload.length, 2);
	body.set(payload, 4);
	const [a, b] = checksum(body);
	return Buffer.concat([Buffer.from([SYNC1, SYNC2]), body, Buffer.from([a, b])]);
}

export interface UbxMessage { cls: number; id: number; frame: Buffer }

/** Pulls whole, checksum-verified frames out of a byte stream that may also hold other data (gpsd's raw mode repeats NMEA and JSON). */
export class UbxParser {
	private buf = Buffer.alloc(0);
	push(chunk: Buffer): UbxMessage[] {
		this.buf = Buffer.concat([this.buf, chunk]);
		const out: UbxMessage[] = [];
		let i = 0;
		for (;;) {
			const j = this.buf.indexOf(SYNC1, i);
			if (j < 0 || j + 8 > this.buf.length) { i = j < 0 ? this.buf.length : j; break; }
			if (this.buf[j + 1] !== SYNC2) { i = j + 1; continue; }
			const len = this.buf.readUInt16LE(j + 4);
			if (j + 8 + len > this.buf.length) { i = j; break; }
			const [a, b] = checksum(this.buf.subarray(j + 2, j + 6 + len));
			if (a === this.buf[j + 6 + len] && b === this.buf[j + 7 + len]) {
				out.push({ cls: this.buf[j + 2], id: this.buf[j + 3], frame: Buffer.from(this.buf.subarray(j, j + 8 + len)) });
				i = j + 8 + len;
			} else i = j + 1;
		}
		this.buf = this.buf.subarray(i);
		return out;
	}
}

/** Asks the receiver to send out its whole navigation database as UBX-MGA-DBD messages. */
export const DBD_POLL = ubxFrame(CLASS_MGA, ID_MGA_DBD);
export const isDbd = (m: UbxMessage) => m.cls === CLASS_MGA && m.id === ID_MGA_DBD;

/** UBX-MGA-INI-POS_LLH: a rough position. `accuracyM` is how far off it might be. */
export function iniPosition(lat: number, lon: number, altM: number, accuracyM: number): Buffer {
	const p = Buffer.alloc(20);
	p[0] = 0x01;
	p.writeInt32LE(Math.round(lat * 1e7), 4);
	p.writeInt32LE(Math.round(lon * 1e7), 8);
	p.writeInt32LE(Math.round(altM * 100), 12);
	p.writeUInt32LE(Math.min(0xffffffff, Math.round(accuracyM * 100)), 16);
	return ubxFrame(CLASS_MGA, ID_MGA_INI, p);
}

/** UBX-MGA-INI-TIME_UTC: the time now, good to within `accuracyS`. */
export function iniTime(now: Date, accuracyS: number): Buffer {
	const p = Buffer.alloc(24);
	p[0] = 0x10;
	p[3] = 0x80; // Leap seconds unknown (-128).
	p.writeUInt16LE(now.getUTCFullYear(), 4);
	p[6] = now.getUTCMonth() + 1; p[7] = now.getUTCDate();
	p[8] = now.getUTCHours(); p[9] = now.getUTCMinutes(); p[10] = now.getUTCSeconds();
	p.writeUInt32LE(now.getUTCMilliseconds() * 1e6, 12);
	p.writeUInt16LE(Math.min(0xffff, Math.round(accuracyS)), 16);
	return ubxFrame(CLASS_MGA, ID_MGA_INI, p);
}

/** What is kept between drives. */
export interface GpsAiding {
	savedAt: number;
	lat: number;
	lon: number;
	alt: number;
	/** Hex of each saved UBX-MGA-DBD frame. */
	frames: string[];
}

/** An almanac stays useful for weeks; older than this it is no help. */
export const AIDING_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FRAMES = 600;

export function parseAiding(raw: string | null, now: number): GpsAiding | null {
	if (!raw) return null;
	try {
		const a = JSON.parse(raw);
		const ok = a && Number.isFinite(a.savedAt) && Number.isFinite(a.lat) && Number.isFinite(a.lon) && Number.isFinite(a.alt)
			&& Math.abs(a.lat) <= 90 && Math.abs(a.lon) <= 180 && Array.isArray(a.frames);
		if (!ok || now < a.savedAt || now - a.savedAt > AIDING_MAX_AGE_MS) return null;
		const frames = a.frames.filter((f: unknown): f is string => typeof f === "string" && /^([0-9a-f]{2})+$/i.test(f)).slice(0, MAX_FRAMES);
		return { savedAt: a.savedAt, lat: a.lat, lon: a.lon, alt: a.alt, frames };
	} catch { return null; }
}
