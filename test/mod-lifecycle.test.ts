import { changeConversation } from "../src/core/conversation-transition.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { inspectPlugin } from "../src/plugins/manifest.js";
import { loadPluginMods } from "../src/plugins/mods.js";

test("portable lifecycle hooks share a chain, initialize once and report one turn across tool steps", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-lifecycle-")), lifetime = new AbortController();
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"),
    TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0",
    TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" } });
  t.after(() => { lifetime.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const notices: string[] = [];
  harness.host.bind({ ui: { ...harness.host.currentContext().ui, notify: text => { notices.push(text); } } });
  for (const name of ["first", "second"]) {
    const root = join(cwd, name); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
    writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name }));
    writeFileSync(join(root, "hooks", "hooks.json"), '{"modules":["./register.mjs"]}');
    writeFileSync(join(root, "hooks", "register.mjs"), `export function register(on){
      on('session.start',async($,e,next)=>{if(next.origin.plugin!=='engine'||e.isInteractive||e.surface!==null)throw Error('wrong source');await $.ui.notify('${name}:start');const r=await next(e);await $.ui.notify('${name}:started:'+r.cwd);return r});
      on('session.end',async($,e,next)=>{await $.ui.notify('${name}:shutdown:'+JSON.stringify(e));return next(e)});
      on('turn.start',async($,e,next)=>{await $.ui.notify('${name}:turn:'+JSON.stringify(e));return next(e)});
      on('turn.complete',async($,e,next)=>{await $.ui.notify('${name}:end:'+JSON.stringify(e));const r=await next(e);return {...r,text:'${name}('+r.text+')'}});
    }`);
    await harness.host.setBundle(name, api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: harness.session.id }), lifetime.signal));
  }
  let calls = 0;
  harness.tools.register({ name: "fixture_read", description: "Read fixture", schema: { type: "object" }, handler: async () => "Read" });
  const provider = { id: "fixture", models: ["model"], complete: async () => {
    calls++;
    return { text: calls === 1 ? "Working" : "Final answer", stopReason: calls === 1 ? "tool_use" as const : "end" as const,
      toolCalls: calls === 1 ? [{ type: "tool_call" as const, id: "read", name: "fixture_read", input: {} }] : [],
      usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 3 } };
  } };
  await runTurn({ ...harness.deps(async () => true), provider }, "USER_REQUEST", () => {}, lifetime.signal);
  assert.equal(calls, 2);
  assert.deepEqual(notices.slice(0, 2), ["first:start", "second:start"]);
  assert.match(notices[2]!, /^second:started:/); assert.match(notices[3]!, /^first:started:/);
  const starts = notices.filter(value => value.startsWith("first:turn:")), ends = notices.filter(value => value.startsWith("first:end:"));
  assert.equal(starts.length, 1); assert.equal(ends.length, 1);
  const start = JSON.parse(starts[0]!.slice("first:turn:".length)), end = JSON.parse(ends[0]!.slice("first:end:".length));
  assert.equal(start.text, "USER_REQUEST"); assert.equal(end.turnId, start.turnId); assert.equal(end.reason, "answer");
  assert.equal(end.answer, "Final answer"); assert.equal(end.usage.input_tokens, 20); assert.equal(end.usage.cache_read_input_tokens, 6);
  assert.ok(notices.includes("first(second(Final answer))"));
  await harness.host.emit("session_start", { reason: "new" });
  assert.equal(notices.filter(value => value === "first:start").length, 1);
  assert.doesNotMatch(JSON.stringify(harness.session.history()), /first\(second/);
  const previousId = harness.session.id;
  await changeConversation(harness, { fresh: true }, lifetime.signal);
  assert.equal(notices.filter(value => value === "first:start").length, 2);
  await changeConversation(harness, { id: previousId }, lifetime.signal);
  assert.equal(notices.filter(value => value === "first:start").length, 3);
  for (const reason of ["workspace_switch", "client_shutdown", "prompt_input_exit", "other"] as const) {
    await harness.host.emit("session_shutdown", { reason });
    const ended = notices.filter(value => value.startsWith("first:shutdown:")).at(-1)!;
    assert.deepEqual(JSON.parse(ended.slice("first:shutdown:".length)),
      { reason, sessionId: harness.session.id, resume: { id: harness.session.id } });
  }
});
