import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { ComputerOverlay, computerOverlayWanted, diveVoiceEvent, keyChordNames, overlayEvents, setDiveOverlay, showDiveVoice } from "../src/tools/computer-overlay.js";
import { registerComputerUse, type ComputerUseModule } from "../src/tools/computer-use.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { ToolContext } from "../src/core/types.js";

test("i tasti si leggono come li legge computer_key", () => {
  assert.deepEqual(keyChordNames(["CTRL+L", "DELETE"]), [["Ctrl", "L"], ["Del"]]);
  assert.deepEqual(keyChordNames(["ctrl", "shift", "t"]), [["Ctrl", "Shift", "T"]]);
  assert.deepEqual(keyChordNames(["TAB", "TAB"]), [["Tab"], ["Tab"]]);
  assert.deepEqual(keyChordNames("alt+f4"), [["Alt", "F4"]]);
  assert.deepEqual(keyChordNames(["VK_VOLUME_MUTE", "enter", "arrow-down"]), [["Volumemute"], ["Enter"], ["↓"]]);
});

test("un clic, un'attivazione, un trascinamento e una scorciatoia diventano movimento e tasti", () => {
  assert.deepEqual(overlayEvents({ type: "action", phase: "start", action: "computer_activate", pointer: { x: 10, y: 20 } }),
    [{ t: "point", x: 10, y: 20, kind: "click" }]);
  assert.deepEqual(overlayEvents({ type: "action", phase: "start", action: "computer_click", pointer: { x: 1, y: 2 }, input: { mouse: { button: "left", clicks: 2 } } }),
    [{ t: "point", x: 1, y: 2, kind: "double" }]);
  assert.deepEqual(overlayEvents({ type: "action", phase: "start", action: "computer_drag", pointer: { x: 5, y: 5 }, input: { mouse: { drag: true, dx: 10, dy: -5 } } }),
    [{ t: "point", x: 5, y: 5, kind: "drop", toX: 15, toY: 0 }]);
  assert.deepEqual(overlayEvents({ type: "action", phase: "start", action: "computer_key", input: { keyboard: { keys: [17, 76] } } },
    { name: "computer_key", input: { keys: ["CTRL+L"], repeat: 3 } }), [{ t: "keys", chords: [["Ctrl", "L"]], times: 3 }]);
  assert.deepEqual(overlayEvents({ type: "action", phase: "complete", action: "computer_click", pointer: { x: 1, y: 2 } }), []);
});

test("del testo scritto arriva solo quanti caratteri, di un valore del vault solo che c'e'", () => {
  assert.deepEqual(overlayEvents({ type: "action", phase: "start", action: "computer_fill", pointer: { x: 3, y: 4 },
    input: { keyboard: { characterCount: 12, keys: ["Ctrl", "A"] } } }),
    [{ t: "point", x: 3, y: 4, kind: "type" }, { t: "keys", chords: [["Ctrl", "A"]], label: "Scrive 12 caratteri" }]);
  assert.deepEqual(overlayEvents({ type: "action", phase: "start", action: "computer_type", input: { keyboard: { secret: true, keys: ["Enter"] } } }),
    [{ t: "keys", chords: [["Enter"]], label: "Valore del vault" }]);
  const batch = { name: "computer_batch", input: { steps: [
    { action: "activate", target_id: "a" }, { action: "key", keys: ["CTRL+S"] }, { action: "fill", target_id: "b", text: "ciao", submit: true }, { action: "fill", target_id: "c" },
  ] } };
  assert.deepEqual(overlayEvents({ type: "batch_step", phase: "start", stepIndex: 1, action: "computer_activate", pointer: { x: 9, y: 9 } }, batch),
    [{ t: "point", x: 9, y: 9, kind: "click" }]);
  assert.deepEqual(overlayEvents({ type: "batch_step", phase: "start", stepIndex: 2, action: "computer_key" }, batch), [{ t: "keys", chords: [["Ctrl", "S"]] }]);
  const typed = overlayEvents({ type: "batch_step", phase: "start", stepIndex: 3, action: "computer_fill", pointer: { x: 1, y: 1 } }, batch);
  assert.deepEqual(typed, [{ t: "point", x: 1, y: 1, kind: "type" }, { t: "keys", chords: [["Enter"]], label: "Scrive 4 caratteri" }]);
  assert.doesNotMatch(JSON.stringify(typed), /ciao/);
  assert.deepEqual(overlayEvents({ type: "batch_step", phase: "start", stepIndex: 4, action: "computer_fill" }, batch), [{ t: "keys", label: "Valore del vault" }]);
});

function fakeChild() {
  const stdin = new PassThrough(), lines: string[] = [];
  let ended = false;
  stdin.on("data", chunk => lines.push(...String(chunk).split("\n").filter(Boolean)));
  stdin.on("finish", () => { ended = true; });
  const child = Object.assign(new EventEmitter(), { stdin, unref: () => {} }) as unknown as ChildProcess;
  return { child, lines, ended: () => ended };
}

test("l'overlay parte con Dive in ascolto o con TALOS_COMPUTER_OVERLAY=1 e si chiude quando Dive si ferma", async () => {
  assert.equal(computerOverlayWanted({}, false), false);
  assert.equal(computerOverlayWanted({ TALOS_COMPUTER_OVERLAY: "1" }, false), true);
  assert.equal(computerOverlayWanted({ TALOS_COMPUTER_OVERLAY: "0" }, true), false);
  const fake = fakeChild();
  let spawned = 0;
  const overlay = new ComputerOverlay({ env: {}, platform: "win32", spawn: (file, args) => { spawned++; assert.equal(file, "powershell.exe"); assert.ok(args.includes("-EncodedCommand")); return fake.child; } });
  const click = { type: "action", phase: "start", action: "computer_click", pointer: { x: 4, y: 8 } };
  overlay.show(click);
  assert.equal(spawned, 0);
  setDiveOverlay(true);
  overlay.show(click);
  overlay.show(click);
  await new Promise(r => setImmediate(r));
  assert.equal(spawned, 1);
  assert.deepEqual(fake.lines.map(line => JSON.parse(line)), [{ t: "point", x: 4, y: 8, kind: "click" }, { t: "point", x: 4, y: 8, kind: "click" }]);
  setDiveOverlay(false);
  await new Promise(r => setImmediate(r));
  assert.equal(fake.ended(), true);
});

test("Computer Use passa al modulo gli eventi e la chiamata in corso", async () => {
  const shown: unknown[] = [];
  const overlay = { show: (event: unknown, call: unknown) => shown.push({ event, call }) } as unknown as ComputerOverlay;
  const module: ComputerUseModule = { computerUseTools: (options) => [{ name: "computer_key", description: "key", schema: { type: "object" },
    handler: async () => { (options["onStateEvent"] as (e: object) => void)({ type: "action", phase: "start", action: "computer_key" }); return JSON.stringify({ ok: true }); } }] };
  const registry = new ToolRegistry();
  registerComputerUse(registry, { TALOS_COMPUTER_USE_MODULE: resolve("computer-module.cjs"), TALOS_COMPUTER_USE_CONSENT: "session" }, { platform: "win32", load: () => module, overlay });
  const ctx: ToolContext = { cwd: process.cwd(), signal: new AbortController().signal, confirm: async () => true, sessionId: "one" };
  await registry.get("computer_key")!.handler({ keys: ["CTRL+L"] }, ctx);
  assert.deepEqual(shown, [{ event: { type: "action", phase: "start", action: "computer_key" }, call: { name: "computer_key", input: { keys: ["CTRL+L"] } } }]);
});

test("Dive porta la trascrizione nell'isola in alto e la chiude quando si ferma", async () => {
  assert.deepEqual(diveVoiceEvent({ kind: "listening" }), { t: "voice", state: "listening" });
  assert.deepEqual(diveVoiceEvent({ kind: "partial", text: " apri la " }), { t: "voice", state: "partial", text: "apri la" });
  assert.deepEqual(diveVoiceEvent({ kind: "partial", text: "" }), { t: "voice", state: "listening" });
  assert.deepEqual(diveVoiceEvent({ kind: "sent", text: "apri la calcolatrice" }), { t: "voice", state: "sent", text: "apri la calcolatrice" });
  assert.deepEqual(diveVoiceEvent({ kind: "error" }), { t: "voice", state: "off" });
  const fake = fakeChild();
  let spawned = 0;
  const overlay = new ComputerOverlay({ env: {}, platform: "win32", spawn: () => { spawned++; return fake.child; } });
  showDiveVoice({ kind: "stopped" }, overlay);
  assert.equal(spawned, 0);
  showDiveVoice({ kind: "listening" }, overlay);
  showDiveVoice({ kind: "partial", text: "apri" }, overlay);
  showDiveVoice({ kind: "sent", text: "apri la calcolatrice" }, overlay);
  showDiveVoice({ kind: "stopped" }, overlay);
  await new Promise(r => setImmediate(r));
  assert.equal(spawned, 1);
  assert.deepEqual(fake.lines.map(line => JSON.parse(line).state), ["listening", "partial", "sent", "off"]);
  assert.equal(fake.ended(), false);
  await new Promise(r => setTimeout(r, 950));
  assert.equal(fake.ended(), true);
});
