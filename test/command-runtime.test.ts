import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import type { CompletionRequest } from "../src/core/types.js";

async function fixture(t: { after(fn: () => void): void }) {
  const cwd = mkdtempSync(join(tmpdir(), "command-runtime-"));
  const harness = await bootstrap({ cwd, env: { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"),
    TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0",
    TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" } });
  t.after(() => { harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });
  const requests: CompletionRequest[] = [], confirmations: string[] = [];
  harness.providers.register({ id: "fixture", models: ["model"], complete: async request => {
    requests.push(request); return { text: "Done", stopReason: "end", toolCalls: [] };
  } });
  harness.setModel("fixture/model");
  harness.host.bind({ ui: { ...harness.host.currentContext().ui, confirm: async title => { confirmations.push(title); return true; } } });
  const invoke = (command: string, args = "") => harness.tools.middleware.withOrigin({ plugin: "caller", tier: "user" }, () =>
    harness.tools.get("command_run")!.handler({ command, args }, harness.host.currentContext().createToolContext!(new AbortController().signal)));
  return { harness, requests, confirmations, invoke, api: harness.host.publicApi() };
}

test("SDK drains prepared commands with raw inspection, plugin provenance and model turns", async t => {
  const f = await fixture(t), inspected: unknown[] = [];
  f.api.registerCommand({ name: "prepared", description: "Prepared prompt", prepare: async args => ({ input: "EXPANDED " + args }), run: async () => null });
  f.api.on("user_prompt_inspect", event => { inspected.push([event.input, event.origin]); });
  await f.invoke("prepared", "example");
  assert.deepEqual(f.confirmations, ["Consenti: command_run"]);
  assert.deepEqual(inspected, [["/prepared example", { kind: "plugin", name: "caller" }]]);
  assert.equal(f.requests.length, 1); assert.match(JSON.stringify(f.requests[0]!.messages), /PLUGIN_REQUEST.*caller/s);
  assert.match(JSON.stringify(f.requests[0]!.messages), /EXPANDED example/);
  assert.equal(f.harness.session.history().filter(message => message.role === "user" && !message.isMeta).length, 0);
});

test("SDK command queue waits for an active model turn and rejects dependent calls", async t => {
  const f = await fixture(t);
  let entered!: () => void, release!: () => void, executed = 0;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  f.api.registerCommand({ name: "local", description: "Local", mode: "local", run: async () => { executed++; return "LOCAL"; } });
  const turn = runTurn({ ...f.harness.deps(async () => true), provider: { id: "held", models: [], complete: async () => {
    entered(); await held; return { text: "Released", stopReason: "end", toolCalls: [] };
  } } }, "User request", () => {}, new AbortController().signal);
  await ready;
  const queued = f.invoke("local");
  await f.harness.host.drainCommands(); assert.equal(executed, 0);
  const ctx = f.harness.host.currentContext().createToolContext!(new AbortController().signal);
  await assert.rejects(f.harness.tools.get("command_run")!.handler({ command: "local" }, { ...ctx, dependsOnTurn: true }), /dipende/);
  release(); await turn; await queued; assert.equal(executed, 1);
  assert.ok(f.harness.session.history().some(message => message.origin?.kind === "plugin" && message.content.some(part => part.type === "text" && part.text === "LOCAL")));
});

test("SDK rejects a command replaced while its consent is pending", async t => {
  const f = await fixture(t); let executed = 0;
  const command = () => ({ name: "mutable", description: "Local", mode: "local" as const, run: async () => { executed++; return "bad"; } });
  f.api.registerCommand(command());
  f.harness.host.bind({ ui: { ...f.harness.host.currentContext().ui, confirm: async () => { f.api.registerCommand(command()); return true; } } });
  await assert.rejects(f.invoke("mutable"), /Definizione/); assert.equal(executed, 0);
});

test("SDK command middleware can preserve a native run by ref without exposing host references", async t => {
  const f = await fixture(t), lifetime = new AbortController(); t.after(() => lifetime.abort()); let executed = 0, reference = 0;
  f.api.registerCommand({ name: "ref-native", description: "Reference fixture", mode: "local", run: async () => { executed++; return "NATIVE_RESULT"; } });
  f.harness.tools.middleware.register("command.run", async (input, next) => {
    const native = await next(input) as { ref: number };
    reference = native.ref; return { ...native, text: "MUST_NOT_REPLACE_NATIVE" };
  }, { plugin: "preserve", signal: lifetime.signal });
  const result = JSON.parse(String(await f.invoke("ref-native")));
  assert.deepEqual(result, { text: "NATIVE_RESULT" }); assert.ok(reference > 0); assert.equal(executed, 1);
  assert.match(JSON.stringify(f.harness.session.history()), /NATIVE_RESULT/);
  assert.doesNotMatch(JSON.stringify(f.harness.session.history()), /MUST_NOT_REPLACE_NATIVE|"ref"/);
});
