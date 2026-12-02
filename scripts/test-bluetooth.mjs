import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

const compile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const library = { exports: {} };
new Function("require", "module", "exports", compile("../src/lib/bluetooth.ts"))(() => ({}), library, library.exports);
const main = compile("../src/bluetoothMain.ts");
const MAC = "AA:BB:CC:DD:EE:FF";
function setup({ powered = true, stored = {}, paired = true, connected = false, icon = "audio-card", trusted = true, staleInfo = false } = {}) {
 const files = new Map(Object.entries(stored));
 const handlers = {}, calls = [];
 let start, interval;
 const info = () => `Device ${MAC}\n\tPaired: ${paired ? "yes" : "no"}\n\tTrusted: ${trusted ? "yes" : "no"}\n\tConnected: ${connected && !staleInfo ? "yes" : "no"}\n${icon ? `\tIcon: ${icon}\n` : "\tUUID: Audio Sink (0000110b-0000-1000-8000-00805f9b34fb)\n"}`;
 const require = name => {
  if (name === "node:path") return path;
  if (name === "./lib/bluetooth") return library.exports;
  if (name === "electron") return { app: { getPath: () => "/data", on: () => {} }, ipcMain: { handle: (key, fn) => { handlers[key] = fn; } } };
  if (name === "node:fs") return { readFileSync: p => { if (!files.has(p)) throw Error("missing"); return files.get(p); }, writeFileSync: (p, value) => files.set(p, value) };
  if (name === "node:child_process") return { execFile: (_command, args, _options, cb) => {
   calls.push(args.join(" ")); let out = "";
   if (args[0] === "show") out = `Controller adapter\n Powered: ${powered ? "yes" : "no"}\n`;
   if (args[0] === "power") powered = args[1] === "on";
   if (args[0] === "devices") out = paired ? `Device ${MAC} Speaker\n` : "";
   if (args[0] === "info") out = info();
   if (args[0] === "connect") connected = true;
   if (args[0] === "disconnect") connected = false;
   if (args[0] === "trust") trusted = true;
   cb(null, out, "");
  } };
  throw Error(name);
 };
 const mod = { exports: {} };
 new Function("require", "module", "exports", "process", "setTimeout", "setInterval", "clearTimeout", "clearInterval", main)(require, mod, mod.exports, { platform: "linux", env: {} }, cb => { start = cb; }, cb => { interval = cb; }, () => {}, () => {});
 mod.exports.registerBluetoothIpc();
 const tick = async cb => { cb(); for (let i = 0; i < 30; i++) await Promise.resolve(); };
 return { handlers, calls, files, start: () => tick(start), retry: () => tick(interval) };
}

test("powers adapter and adopts the only trusted paired speaker on boot", async () => {
 const s = setup({ powered: false, icon: null });
 await s.start();
 assert.ok(s.calls.includes("power on"));
 assert.ok(s.calls.includes(`connect ${MAC}`));
 assert.equal(s.files.get(path.join("/data", "last-bluetooth-speaker")), MAC);
});

test("disconnect and Bluetooth off suppress automatic reconnection", async () => {
 const s = setup({ stored: { [path.join("/data", "last-bluetooth-speaker")]: MAC } });
 await s.start();
 await s.handlers["bt:action"]({}, MAC, "disconnect");
 await s.retry();
 assert.equal(s.calls.filter(call => call === `connect ${MAC}`).length, 1);
 await s.handlers["bt:power"]({}, false);
 await s.retry();
 assert.equal(s.calls.filter(call => call === "power on").length, 0);
});

test("manual connection remembers an audio sink even before BlueZ reports connected", async () => {
 const s = setup({ icon: null, staleInfo: true });
 await s.handlers["bt:action"]({}, MAC, "connect");
 assert.equal(s.files.get(path.join("/data", "last-bluetooth-speaker")), MAC);
 assert.ok(s.calls.includes(`trust ${MAC}`));
});

test("Bluetooth switched off in Brava stays off across startup", async () => {
 const s = setup({ powered: false, stored: { [path.join("/data", "bluetooth-power")]: "off", [path.join("/data", "last-bluetooth-speaker")]: MAC } });
 await s.start(); await s.retry();
 assert.deepEqual(s.calls, []);
});

test("disconnecting an existing speaker before the first startup retry prevents adoption", async () => {
 const s = setup({ connected: true });
 await s.handlers["bt:action"]({}, MAC, "disconnect");
 await s.start();
 assert.ok(!s.calls.includes(`connect ${MAC}`));
});
