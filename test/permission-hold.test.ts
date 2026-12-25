import { test } from "node:test";
import assert from "node:assert/strict";
import { stdin, stdout } from "node:process";
import { selectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { draftHoldsPermission, TypeAheadGuard, waitForDraft } from "../src/tui/permission-hold.js";

function terminal(t: { after(fn: () => void): void }) {
  const restorers: (() => void)[] = [];
  const set = (object: object, key: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(object, key);
    restorers.push(() => { if (old) Object.defineProperty(object, key, old); else Reflect.deleteProperty(object, key); });
    Object.defineProperty(object, key, { configurable: true, writable: true, value });
  };
  set(stdin, "isTTY", true); set(stdout, "isTTY", true); set(stdout, "rows", 24);
  set(stdin, "setRawMode", () => stdin); set(stdout, "write", () => true);
  t.after(() => { for (const restore of restorers.reverse()) restore(); });
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
const options = [{ key: "yes", label: "Yes", detail: "", value: true }, { key: "no", label: "No", detail: "", value: false }];

function ask(draft?: () => { pending: boolean; idleMs: number }, signal?: AbortSignal) {
  const seen = { overlays: 0, notices: [] as (string | null)[] };
  const ctl = { pause() {}, resume() {}, write() {}, setOverlay(lines: string[] | null) { if (lines) seen.overlays++; },
    setRoomStatus(label: string | null) { seen.notices.push(label); }, ...(draft ? { draftActivity: draft } : {}) };
  const answer = selectOption({ title: "Allow", hint: "pwd", permission: true, options, currentKey: "yes", theme, ctl, terminalColumns: () => 80, ...(signal ? { signal } : {}) });
  return { answer, seen };
}

test("Invio e numeri premuti mentre compare la richiesta non approvano nulla", async t => {
  terminal(t);
  const { answer } = ask();
  let settled = false;
  void answer.then(() => { settled = true; });
  stdin.emit("data", Buffer.from("ciao\r1\r"));
  await sleep(30);
  assert.equal(settled, false);
  await sleep(450);
  stdin.emit("data", Buffer.from("w"));
  stdin.emit("data", Buffer.from("\r"));
  await sleep(30);
  assert.equal(settled, false);
  await sleep(450);
  stdin.emit("data", Buffer.from("\r"));
  assert.equal((await answer)?.value, true);
});

test("Esc rifiuta anche nei primi istanti", async t => {
  terminal(t);
  const { answer } = ask();
  stdin.emit("data", Buffer.from("\x03"));
  assert.equal(await answer, null);
});

test("con una bozza in scrittura la richiesta aspetta, avvisa e compare quando la bozza parte", async t => {
  terminal(t);
  let pending = true;
  const { answer, seen } = ask(() => ({ pending, idleMs: 0 }));
  await sleep(150);
  assert.equal(seen.overlays, 0);
  assert.equal(typeof seen.notices[0], "string");
  pending = false;
  await sleep(150);
  assert.ok(seen.overlays > 0);
  assert.equal(seen.notices.at(-1), null);
  stdin.emit("data", Buffer.from("\x03"));
  assert.equal(await answer, null);
});

test("l'attesa finisce con l'annullamento o quando la bozza resta ferma", async t => {
  terminal(t);
  const controller = new AbortController();
  const { answer, seen } = ask(() => ({ pending: true, idleMs: 0 }), controller.signal);
  controller.abort();
  assert.equal(await answer, null);
  assert.equal(seen.overlays, 0);
  const started = Date.now();
  await waitForDraft({ draftActivity: () => ({ pending: true, idleMs: Date.now() - started }) }, undefined, { idleMs: 60, pollMs: 10 });
  assert.ok(Date.now() - started >= 50);
});

test("la guardia riparte a ogni carattere digitato", () => {
  let now = 0;
  const guard = new TypeAheadGuard(() => now, 400);
  now = 399; assert.equal(guard.active, true);
  now = 400; assert.equal(guard.active, false);
  guard.typed(); now = 700; assert.equal(guard.active, true);
});

test("il compositore segnala la bozza solo mentre la si scrive", () => {
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const probe = input as unknown as { active: boolean; buffer: string; lastEditAt: number };
  probe.active = true;
  assert.equal(input.draftActivity().pending, false);
  probe.buffer = "bozza"; probe.lastEditAt = Date.now();
  assert.equal(draftHoldsPermission(input), true);
  probe.lastEditAt = Date.now() - 60_000;
  assert.equal(draftHoldsPermission(input), false);
  probe.active = false;
});
