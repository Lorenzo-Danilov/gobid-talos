import { test } from "node:test";
import assert from "node:assert/strict";
import type { PiConfig } from "../src/core/config.js";
import { DEFAULT_USER_GUIDE } from "../src/core/user-guide.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { Dictation, dictatedText, microphoneLease } from "../src/tui/dictation.js";
import type { InputControl } from "../src/tui/repl.js";
import { DiveSession, type DiveSessionDeps, type DiveStatus } from "../src/voice/dive-session.js";
import type { TranscriberHandlers } from "../src/voice/transcriber.js";

function voice() {
  const state = { open: 0, stops: 0, calls: [] as string[], speech: undefined as TranscriberHandlers | undefined, manual: undefined as boolean | undefined };
  const deps: Pick<DiveSessionDeps, "spec" | "microphone" | "transcriber"> = {
    transcriber: async (_speech, _env, handlers, _signal, _deps, mode) => {
      state.speech = handlers; state.manual = mode?.manual;
      return { rate: 1000, push() {}, begin: () => { state.calls.push("begin"); }, end: () => { state.calls.push("end"); }, close() {} };
    },
    spec: () => ({ label: "microfono finto", command: "rec", args: [] }),
    microphone: () => { state.open++; return { label: "microfono finto", stop: () => { state.stops++; } }; },
  };
  return { state, deps };
}

function control(text = "", cursor = text.length) {
  const box = { text, cursor }, notices: string[] = [], capture: boolean[] = [], sent: string[] = [];
  const ctl = { readPromptBox: () => ({ ...box }), fillPromptBox: (value: string) => { box.text = box.text.slice(0, box.cursor) + value + box.text.slice(box.cursor); box.cursor += value.length; return { isFilled: true }; },
    setRoomStatus: (label: string | null) => { if (label) notices.push(label); }, setVoiceCapture: (active: boolean) => { capture.push(active); }, submitExternal: (line: string) => { sent.push(line); return true; } } as unknown as InputControl;
  return { box, notices, capture, sent, ctl };
}
const free = (owner: "dive" | "dictation") => { const lease = microphoneLease(owner); assert.equal(lease.claim(), undefined); lease.release(); };
const harness = { config: { userGuide: { ...DEFAULT_USER_GUIDE, pushToTalk: false, enabled: false } } as unknown as PiConfig, env: {} };

test("dictated words land in the draft, are never sent and the microphone closes", async () => {
  const v = voice(), c = control("Ciao"), dictation = new Dictation(harness, c.ctl, v.deps);
  await dictation.toggle();
  assert.equal(v.state.manual, true); assert.equal(v.state.open, 1); assert.equal(c.capture.at(-1), true);
  await dictation.toggle();
  assert.deepEqual(v.state.calls, ["begin", "end"]);
  v.state.speech!.final("come\nstai \x1b[2J oggi");
  assert.equal(c.box.text, "Ciao come stai [2J oggi");
  assert.deepEqual(c.sent, []);
  assert.equal(dictation.active, false); assert.equal(v.state.stops, 1); assert.equal(c.capture.at(-1), false);
  assert.equal(harness.config.userGuide?.enabled, false, "Dive settings do not change");
});

test("silence, missing answers, service errors and a cancelled start all release the microphone", async () => {
  const silent = voice(), a = control(), first = new Dictation(harness, a.ctl, silent.deps);
  await first.toggle(); await first.toggle(); silent.state.speech!.final("  ");
  assert.equal(first.active, false); assert.equal(a.box.text, ""); free("dive");
  const mute = voice(), b = control(), second = new Dictation(harness, b.ctl, mute.deps, 20);
  await second.toggle(); await second.toggle(); await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(second.active, false); assert.equal(mute.state.stops, 1); free("dive");
  const broken = control(), third = new Dictation(harness, broken.ctl, { ...voice().deps, transcriber: async () => { throw new Error("manca la chiave"); } });
  await third.toggle();
  assert.equal(third.active, false); assert.match(broken.notices.at(-1)!, /manca la chiave/); free("dive");
  const failing = new DiveSession({ ...voice().deps, transcriber: async () => { throw new Error("manca la chiave"); }, guide: () => DEFAULT_USER_GUIDE, env: () => ({}), submit: () => true, status: () => {}, lease: microphoneLease("dive") });
  assert.ok(await failing.start()); free("dictation");
  const early = voice(), d = control(), fourth = new Dictation(harness, d.ctl, early.deps);
  const starting = fourth.toggle(); await fourth.toggle(); await starting;
  assert.equal(fourth.active, false); assert.equal(early.state.open, early.state.stops);
  free("dive");
});

test("Dive and dictation never hold the microphone together, in either order", async () => {
  const statuses: DiveStatus[] = [], d = voice(), v = voice(), c = control();
  const dive = new DiveSession({ ...d.deps, guide: () => DEFAULT_USER_GUIDE, env: () => ({}), submit: () => true, status: status => { statuses.push(status); }, lease: microphoneLease("dive") });
  const dictation = new Dictation(harness, c.ctl, v.deps);
  await dive.start(); await dictation.toggle();
  assert.equal(v.state.open, 0); assert.equal(dive.state, "listening"); assert.match(c.notices.at(-1)!, /Dive/);
  dive.stop(); await dictation.toggle();
  assert.equal(v.state.open, 1);
  assert.ok(await dive.start()); assert.equal(d.state.open, 1); assert.equal(dictation.active, true); assert.equal(statuses.at(-1)?.kind, "error");
  dictation.stop();
  assert.equal(await dive.start(), undefined); dive.stop();
});

test("dictation stays in the main chat", async () => {
  const v = voice(), c = control(), dictation = new Dictation(harness, Object.assign(c.ctl, { viewedSession: "agente-1" }), v.deps);
  await dictation.toggle();
  assert.equal(v.state.open, 0); assert.equal(dictation.active, false); assert.equal(c.notices.length, 1);
});

test("spaces follow the position of the cursor", () => {
  assert.equal(dictatedText("due", { text: "uno tre", cursor: 3 }), " due");
  assert.equal(dictatedText("due", { text: "uno tre", cursor: 4 }), "due ");
  assert.equal(dictatedText("\n", { text: "", cursor: 0 }), "");
});

test("Alt+D reaches the dictation and the real composer takes the text without sending it", async () => {
  let presses = 0; const sent: string[] = [];
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onDictate: () => { presses++; }, onSubmit: async line => { sent.push(line); }, onQuit() {} });
  const p = ui as unknown as { active: boolean; buffer: string; render(): void; feed(s: string): void };
  p.active = true; p.render = () => {};
  p.feed("Nota:"); p.feed("\x1bd");
  assert.equal(presses, 1);
  const v = voice(), dictation = new Dictation(harness, ui as unknown as InputControl, v.deps);
  await dictation.toggle(); await dictation.toggle(); v.state.speech!.final("compra il pane");
  assert.equal(p.buffer, "Nota: compra il pane");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, []);
  ui.setRoomStatus(null); p.active = false;
});
