import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const source = await readFile(new URL("../src/lib/ubx.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { UbxParser, ubxFrame, DBD_POLL, isDbd, iniPosition, iniTime, parseAiding, AIDING_MAX_AGE_MS } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

test("the database poll is the documented frame", () => {
	assert.deepEqual([...DBD_POLL.subarray(0, 6)], [0xb5, 0x62, 0x13, 0x80, 0, 0]);
});

test("frames come out of a noisy stream, split across chunks", () => {
	const a = ubxFrame(0x13, 0x80, Buffer.from("hello"));
	const b = ubxFrame(0x01, 0x07, Buffer.alloc(92, 7));
	const stream = Buffer.concat([Buffer.from('{"class":"TPV"}\n$GPGGA,1,2\r\n'), a, Buffer.from([0xb5, 0x00, 0x62]), b]);
	const parser = new UbxParser();
	const got = [];
	for (let i = 0; i < stream.length; i += 7) got.push(...parser.push(stream.subarray(i, i + 7)));
	assert.equal(got.length, 2);
	assert.equal(isDbd(got[0]), true);
	assert.equal(isDbd(got[1]), false);
	assert.deepEqual(got[0].frame, a);
	assert.deepEqual(got[1].frame, b);
});

test("a damaged frame is skipped and the next one still found", () => {
	const good = ubxFrame(0x13, 0x80, Buffer.from("ok"));
	const bad = Buffer.from(good); bad[bad.length - 3] ^= 0xff;
	const got = new UbxParser().push(Buffer.concat([bad, good]));
	assert.equal(got.length, 1);
	assert.deepEqual(got[0].frame, good);
});

test("position and time messages carry the right fields", () => {
	const pos = iniPosition(-43.5, 172.6, 12.5, 10000);
	assert.equal(pos.readUInt16LE(4), 20);
	assert.equal(pos[6], 0x01);
	assert.equal(pos.readInt32LE(6 + 4), Math.round(-43.5 * 1e7));
	assert.equal(pos.readInt32LE(6 + 8), Math.round(172.6 * 1e7));
	assert.equal(pos.readInt32LE(6 + 12), 1250);
	assert.equal(pos.readUInt32LE(6 + 16), 1000000);
	const time = iniTime(new Date(Date.UTC(2026, 11, 6, 5, 4, 3, 500)), 2);
	assert.equal(time.readUInt16LE(4), 24);
	assert.equal(time[6], 0x10);
	assert.equal(time[6 + 3], 0x80);
	assert.equal(time.readUInt16LE(6 + 4), 2026);
	assert.deepEqual([...time.subarray(6 + 6, 6 + 11)], [12, 6, 5, 4, 3]);
	assert.equal(time.readUInt32LE(6 + 12), 500e6);
	assert.equal(time.readUInt16LE(6 + 16), 2);
	// Whole frames parse back.
	assert.equal(new UbxParser().push(Buffer.concat([pos, time])).length, 2);
});

test("saved aiding is only used when it is whole and recent", () => {
	const ok = { savedAt: 1000, lat: -43.5, lon: 172.6, alt: 10, frames: ["b562", "zz", 5] };
	assert.deepEqual(parseAiding(JSON.stringify(ok), 2000)?.frames, ["b562"]);
	assert.equal(parseAiding(JSON.stringify(ok), 1000 + AIDING_MAX_AGE_MS + 1), null);
	assert.equal(parseAiding(JSON.stringify(ok), 500), null);
	assert.equal(parseAiding(JSON.stringify({ ...ok, lat: 200 }), 2000), null);
	assert.equal(parseAiding(null, 2000), null);
	assert.equal(parseAiding("{", 2000), null);
});
