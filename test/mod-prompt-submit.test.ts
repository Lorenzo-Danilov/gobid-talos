import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { loadPluginMods } from "../src/plugins/mods.js";
import { inspectPlugin } from "../src/plugins/manifest.js";

test("portable prompt.submit waits for consent and admission, then lets the attributed model turn continue", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "mod-prompt-submit-")), lifetime = new AbortController();
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"),
    TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0",
    TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" } });
  let release!: () => void, entered!: () => void, admitted!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { entered = resolve; });
  const admission = new Promise<void>(resolve => { admitted = resolve; });
  t.after(() => { release(); lifetime.abort(); harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  let requestSignal: AbortSignal | undefined; const notices: string[] = [], confirmations: string[] = [], sources: unknown[] = [];
  harness.providers.register({ id: "fixture", models: ["model"], complete: async request => {
    requestSignal = request.signal; entered(); await held; request.signal.throwIfAborted();
    assert.match(JSON.stringify(request.messages), /PLUGIN_REQUEST.*submitter/s);
    return { text: "Completed after admission", stopReason: "end", toolCalls: [] };
  } }); harness.setModel("fixture/model");
  harness.host.bind({ ui: { ...harness.host.currentContext().ui,
    confirm: async title => { confirmations.push(title); return true; },
    notify: text => { notices.push(text); if (text === "ADMITTED") admitted(); } } });
  harness.host.publicApi().on("before_agent_start", event => { sources.push(event.origin); });
  const root = join(cwd, "plugin"); mkdirSync(join(root, ".claude-plugin"), { recursive: true }); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"submitter"}');
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.mjs"]}');
  writeFileSync(join(root, "hooks/register.mjs"), `export function register(on){on('session.start',async($,e,next)=>{
    try{await $.prompt.submit({text:'deadlock'});throw Error('Hook accepted')}catch(error){if(!String(error).includes('hook attivo'))throw error}
    $.clock.after(0,async()=>{const result=await $.prompt.submit({text:'PLUGIN_PROMPT_BODY'});if(result.origin.name!=='submitter'||result.text!=='PLUGIN_PROMPT_BODY')throw Error('Wrong admission');await $.ui.notify('ADMITTED')});return next(e)
  })}`);
  await harness.host.setBundle("plugin:submitter", api => loadPluginMods(inspectPlugin(root), api, {}, root, () => ({ session_id: harness.session.id }), lifetime.signal));
  await harness.host.emit("session_start", { reason: "startup" });
  await ready; await admission;
  assert.equal(requestSignal?.aborted, false); assert.equal(harness.execution?.busy, true);
  assert.deepEqual(confirmations, ["Consenti: prompt_submit"]); assert.deepEqual(sources, [{ kind: "plugin", name: "submitter" }]);
  assert.deepEqual(notices, ["ADMITTED"]);
  release(); await harness.execution!.whenIdle();
  assert.match(JSON.stringify(harness.session.history()), /Completed after admission/);
  assert.equal(harness.session.history().filter(message => message.role === "user" && !message.isMeta).length, 0);
});

test("native prompt submission rejects unknown attachment and impersonation fields before admission", async t => {
  const { CommandQueue } = await import("../src/extensions/command-queue.js");
  const { MiddlewareRegistry } = await import("../src/extensions/middleware.js");
  const { promptSubmitTool } = await import("../src/extensions/prompt-service.js");
  const queue = new CommandQueue(); t.after(() => queue.close());
  const tool = promptSubmitTool(queue, new MiddlewareRegistry(), () => undefined);
  const ctx = { cwd: process.cwd(), sessionId: "main", signal: new AbortController().signal, confirm: async () => true };
  for (const input of [{ text: "body", asUser: true }, { text: "body", attachments: "invalid" }, { text: "" }]) await assert.rejects(tool.handler(input, ctx), /non valida/);
  await assert.rejects(tool.handler({ text: "body" }, { ...ctx, dependsOnTurn: true }), /dipende/);
});
