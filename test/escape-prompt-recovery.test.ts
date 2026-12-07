import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { RUNTIME_EVENT_WAKE } from "../src/core/runtime-events.js";

function fixture() {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null,
    hint: () => "", onSubmit: () => pending, onQuit: () => {} });
  const probe = input as unknown as { buffer: string; cursor: number; active: boolean; composerSession: string;
    feed(text: string, flushEscape?: boolean): void; render(): void; runLine(text: string): void; stopRun(restore: boolean): void };
  probe.render = () => {};
  return { input, probe, finish };
}

test("Esc restores the unanswered multiline prompt and image references with cursor at end", async () => {
  const { probe, finish } = fixture();
  const text = "modifica questo\n[Image #2] e continua";
  probe.runLine(text); probe.active = true; probe.feed("\x1b", true); probe.active = false;
  assert.equal(probe.buffer, text); assert.equal(probe.cursor, text.length);
  finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(probe.buffer, text);
});

test("Esc preserves a new draft and never overwrites it when cancellation settles", async () => {
  const { probe, finish } = fixture();
  probe.runLine("originale"); probe.buffer = "nuova bozza"; probe.stopRun(true);
  finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(probe.buffer, "nuova bozza");
});

test("visible responses, remote stops, cleared sessions and internal commands are not restored", async () => {
  for (const kind of ["response", "remote", "clear", "slash", "wake"] as const) {
    const { input, probe, finish } = fixture();
    probe.runLine(kind === "slash" ? "/help" : kind === "wake" ? RUNTIME_EVENT_WAKE : "originale");
    if (kind === "response") input.markResponseStarted();
    if (kind === "clear") input.clearConversation();
    probe.stopRun(kind !== "remote");
    assert.equal(probe.buffer, "", kind);
    finish(); await new Promise(resolve => setImmediate(resolve));
  }
});

test("recovering an unanswered prompt withdraws only its echoes before resubmission", async () => {
  const { input, probe, finish } = fixture();
  const log = probe as unknown as {log: string[]; runAbort: AbortController};
  probe.runLine("continua"); await new Promise(resolve => setImmediate(resolve));
  probe.active = true;
  input.write("EARLIER MESSAGE\n");
  let start = input.logLength(); input.write("continua\n");
  input.registerPromptEcho(start,input.logLength(),log.runAbort.signal);
  input.write("BACKGROUND MESSAGE\n");
  start=input.logLength();input.write("5 related references\n");
  input.registerPromptEcho(start,input.logLength(),log.runAbort.signal);
  probe.stopRun(true);finish();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(probe.buffer,"continua");
  assert.deepEqual(log.log,["EARLIER MESSAGE","BACKGROUND MESSAGE"]);
  probe.active=false;probe.buffer="";probe.runLine("continua");probe.active=true;
  input.write("continua\n");
  await new Promise(resolve=>setImmediate(resolve));probe.active=false;
  assert.equal(log.log.filter(line=>line==="continua").length,1);
});

test("a prompt with a visible response retains its echo when interrupted", async () => {
 const {input,probe,finish}=fixture();
 probe.runLine("originale");await new Promise(resolve=>setImmediate(resolve));probe.active=true;
 const signal=(probe as unknown as {runAbort:AbortController}).runAbort.signal;
 const start=input.logLength();input.write("originale\n");input.registerPromptEcho(start,input.logLength(),signal);
 input.markResponseStarted();probe.stopRun(true);finish();await new Promise(resolve=>setImmediate(resolve));probe.active=false;
 assert.equal(probe.buffer,"");assert.ok((probe as unknown as {log:string[]}).log.includes("originale"));
});
