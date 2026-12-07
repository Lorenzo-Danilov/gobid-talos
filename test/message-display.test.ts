import { test } from "node:test";
import assert from "node:assert/strict";
import { MessageDisplay } from "../src/hooks/message-display.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { normalizeHook } from "../src/hooks/definition.js";
import { saveHook } from "../src/hooks/store.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompletionRequest } from "../src/core/types.js";

test("interactive display hooks serialize complete lines and one final batch without changing the source", async () => {
  const host = new ExtensionHost(new ToolRegistry(), "/tmp"), seen: { delta: string; index: number; final: boolean; id: string }[] = [];
  await host.setBundle("display", api => api.on("message_display", async event => {
    seen.push({ delta: event.delta, index: event.index, final: event.final, id: event.message_id });
    await new Promise(resolve => setTimeout(resolve, 2)); return { displayContent: event.delta.toUpperCase() };
  }));
  let visible = "";
  const display = new MessageDisplay(host, "session", "turn", new AbortController().signal, true, text => visible += text);
  display.push("first "); display.push("line\nlast"); await display.finish();
  assert.equal(visible, "FIRST LINE\nLAST"); assert.deepEqual(seen.map(({ delta, index, final }) => ({ delta, index, final })), [{ delta: "first line\n", index: 0, final: false }, { delta: "last", index: 1, final: true }]);
  assert.equal(new Set(seen.map(event => event.id)).size, 1);
});
test("MessageDisplay changes actual streamed output while the transcript retains original text", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "message-display-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0" };
  saveHook(env, cwd, "user", normalizeHook({ id: "redact", event: "MessageDisplay", type: "command", command: process.execPath, args: ["-e", "let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'MessageDisplay',displayContent:JSON.parse(s).delta.replace(/secret/g,'hidden')}})))"] }));
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.());
  const provider = { id: "fixture", models: [], complete: async (request: CompletionRequest) => {
    request.onDelta?.("a secret\n"); request.onDelta?.("b secret"); return { text: "a secret\nb secret", stopReason: "end" as const, toolCalls: [] };
  } };
  let visible = "";
  await runTurn({ ...harness.deps(async () => true), provider, interactiveDisplay: true }, "Answer", event => { if (event.type === "text") visible += event.delta; }, new AbortController().signal);
  assert.equal(visible, "a hidden\nb hidden");
  assert.match(JSON.stringify(harness.session.history()), /a secret/); assert.doesNotMatch(JSON.stringify(harness.session.history()), /a hidden/);
});
test("headless display transforms once per message and failing hooks keep the original", async () => {
  const host = new ExtensionHost(new ToolRegistry(), "/tmp"); let calls = 0;
  await host.setBundle("inspect", api => api.on("message_display", event => { calls++; assert.equal(event.index, 0); assert.equal(event.final, true); return {}; }));
  let text = ""; const display = new MessageDisplay(host, "session", "turn", new AbortController().signal, false, value => text += value);
  display.push("one\n"); display.push("two"); await display.finish(); assert.equal(calls, 1); assert.equal(text, "one\ntwo");
  const failed = new MessageDisplay({ hasHandlers: () => true, emit: async () => { throw new Error("broken hook"); } }, "session", "turn", new AbortController().signal, false, value => text = value);
  await failed.finish("original"); assert.equal(text, "original");
});
