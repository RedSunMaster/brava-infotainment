// What the phone says happened to a sent destination: node --test scripts/test-phone-send.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { EXPIRY_MS } from "../relay/worker.mjs";

const load = (file, require) => {
	const module = { exports: {} };
	const source = readFileSync(new URL(`../webapp/${file}`, import.meta.url), "utf8");
	new Function("module", "exports", "require", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module, module.exports, require);
	return module.exports;
};
const expiry = load("expiry.ts");
const { nextState } = load("send.ts", () => expiry);
const sent = { id: "a", name: "Museum", at: 1000, state: "waiting" };

test("the phone waits exactly as long as the relay does", () => assert.equal(expiry.EXPIRY_MS, EXPIRY_MS));
test("only a destination that could not have expired counts as collected", () => {
	assert.equal(nextState(sent, "a", 2000), "waiting");
	assert.equal(nextState(sent, null, 2000), "collected");
	assert.equal(nextState(sent, "b", 2000), "replaced");
	assert.equal(nextState(sent, null, 1000 + EXPIRY_MS), "expired");
	assert.equal(nextState({ ...sent, state: "collected" }, null, 1000 + EXPIRY_MS), "collected");
});
