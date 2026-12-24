import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const compiled = ts.transpileModule(await readFile(new URL("../src/lib/bearing.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { turnBetween, lerpBearing } = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

test("a turn is the short way round, however many whole turns apart the two bearings are", () => {
	assert.equal(turnBetween(350, 10), 20);
	assert.equal(turnBetween(10, 350), -20);
	assert.equal(turnBetween(-440, 270), -10);
	assert.equal(turnBetween(800, 90), 10);
	assert.equal(turnBetween(-720, 0), 0);
});

test("driving round and round the block, the view never turns more than the corner", () => {
	for (const way of [90, -90]) {
		let drawn = 0;
		for (let corner = 1; corner <= 20; corner++) {
			const heading = (((corner * way) % 360) + 360) % 360;
			const before = drawn;
			for (let frame = 0; frame < 300; frame++) drawn = lerpBearing(drawn, heading, 0.06);
			assert.ok(Math.abs(drawn - before - way) < 0.5, `corner ${corner} turned the view ${(drawn - before).toFixed(1)} degrees`);
		}
	}
});
