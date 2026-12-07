import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { hookFailureBlocks, hookExitTwo } from "../src/hooks/failure-policy.js";
import { normalizeHookSpec, HOOK_EVENTS } from "../src/hooks/spec.js";
import { runPluginHook } from "../src/plugins/hooks.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { bindCommandHook } from "../src/hooks/bind.js";

const opts = { root: process.cwd(), data: process.cwd(), cwd: process.cwd(), env: process.env, options: {}, signal: new AbortController().signal, context: () => ({}) };
const hook = (event: string, script: string, extra = {}) => normalizeHookSpec({ command: process.execPath, args: ["-e", script], ...extra }, event);
test("failure policy distinguishes observation, finish, async and permission events", () => {
  for (const event of HOOK_EVENTS) {
    const spec = hook(event, "");
    assert.equal(hookFailureBlocks({ ...spec, onFailure: "continue" }), ["PreModelSwitch", "WorktreeCreate", "WorktreeRemove"].includes(event), event);
    if (["Stop", "SubagentStop", "TaskCompleted", "TeammateIdle", "MessageDisplay", "Notification", "SessionStart"].includes(event)) assert.equal(hookFailureBlocks({ ...spec, onFailure: "block" }), false, event);
  }
  assert.equal(hookExitTwo(hook("PermissionRequest", ""), "reject", ""), undefined);
  assert.equal(hookExitTwo(hook("Elicitation", ""), "reject", "")?.block, true);
  assert.equal(hookExitTwo(hook("Stop", ""), "No such file or directory", ""), undefined);
  assert.equal(hookExitTwo(hook("PostToolUse", ""), "inspect output", "")?.systemAppend, "inspect output");
});
test("actual command failures, malformed output and timeouts follow explicit policy", async () => {
  for (const event of ["WorktreeCreate", "WorktreeRemove"]) {
    assert.equal((await runPluginHook(hook(event, "process.exit(1)", { onFailure: "continue" }), {}, opts))?.block, true);
    assert.throws(() => hook(event, "", { async: true }), /devono terminare/);
  }
  for (const script of ["process.exit(1)", "console.log('{broken')", "console.log('[]')", "console.log('true')"]) {
    let ok: boolean | undefined;
    assert.equal((await runPluginHook(hook("PreToolUse", script), {}, { ...opts, onComplete: report => { ok = report.ok; } }))?.block, true);
    assert.equal(ok, false);
    assert.equal(await runPluginHook(hook("PreToolUse", script, { onFailure: "continue" }), {}, opts), undefined);
  }
  assert.equal((await runPluginHook(hook("PreToolUse", "process.exit(2)", { onFailure: "continue" }), {}, opts))?.block, true);
  assert.equal(await runPluginHook(hook("Stop", "process.exit(1)", { onFailure: "block" }), {}, opts), undefined);
  assert.equal((await runPluginHook(hook("PreToolUse", "setTimeout(()=>{},5000)", { timeout: 1, onFailure: "block" }), {}, opts))?.block, true);
  const missing = normalizeHookSpec({ command: "/missing/talos-hook-fixture", args: [], onFailure: "block" }, "PreToolUse");
  assert.equal((await runPluginHook(missing, {}, opts))?.block, true);
});
test("HTTP non-2xx and invalid JSON are failures; unsuccessful once hooks run again", async t => {
  const server = createServer((request, response) => { response.statusCode = request.url === "/error" ? 503 : 200; response.end("invalid JSON"); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => server.close());
  const address = server.address() as { port: number };
  for (const path of ["/error", "/invalid"]) {
    const spec = normalizeHookSpec({ type: "http", url: `http://127.0.0.1:${address.port}${path}`, onFailure: "block" }, "PreToolUse");
    assert.equal((await runPluginHook(spec, {}, opts))?.block, true);
    assert.equal(await runPluginHook({ ...spec, onFailure: "continue" }, {}, opts), undefined);
  }
  let runs = 0; const host = new ExtensionHost(new ToolRegistry(), process.cwd());
  await host.setBundle("once", api => bindCommandHook(api, hook("PreToolUse", "console.log('{broken')", { once: true }), { ...opts, allowOnce: true, onRun: () => { runs++; } }));
  await host.emit("tool_call", { toolName: "read_file", input: {} });
  await host.emit("tool_call", { toolName: "read_file", input: {} });
  assert.equal(runs, 2); await host.setBundle("once", null);
});

test("un hook che esce con 127 dice che il comando non e' stato trovato", async () => {
  const reports: { exitCode?: number }[] = [];
  const outcome = await runPluginHook(hook("PreToolUse", "process.exit(127)"), {}, { ...opts, onComplete: (report: { exitCode?: number }) => reports.push(report) });
  assert.equal(outcome?.block, true);
  assert.match(outcome?.reason ?? "", /127/);
  assert.match(outcome?.reason ?? "", /non trovato/);
  assert.equal(reports[0]?.exitCode, 127);
  const plain = await runPluginHook(hook("PreToolUse", "process.exit(1)"), {}, opts);
  assert.equal(plain?.reason, "Hook non riuscito o scaduto.");
});
