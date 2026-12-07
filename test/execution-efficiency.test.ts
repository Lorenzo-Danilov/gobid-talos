import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExecutionGuidance, isSmallPresentationChange } from "../src/core/execution-guidance.js";
import { queuedConfirmation } from "../src/core/permission-queue.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { runTurn } from "../src/core/agent.js";
import { Session } from "../src/core/session.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { disposeProgramKernels } from "../src/tools/program.js";
import type { AgentEvent, CompletionRequest, Provider, ToolCallPart, ToolResultPart } from "../src/core/types.js";

const call = (name: string, input = {}): ToolCallPart => ({ type: "tool_call", id: "c", name, input });
const ok: ToolResultPart = { type: "tool_result", callId: "c", output: "ok", isError: false };

test("parallel work: confirmations stay ordered and cancelled queued calls do not prompt", async () => {
  const controller = new AbortController();
  const actions: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const confirm = async (action: string) => { actions.push(action); await gate; return true; };
  const first = queuedConfirmation(confirm, "first", "", new AbortController().signal);
  const second = queuedConfirmation(confirm, "second", "", controller.signal);
  await Promise.resolve();
  assert.deepEqual(actions, ["first"]);
  controller.abort();
  release();
  assert.deepEqual(await Promise.all([first, second]), [true, false]);
  assert.deepEqual(actions, ["first"]);
});

test("efficiency: bounded reminders only for repeated successful single actions", () => {
  const guide = new ExecutionGuidance();
  assert.equal(guide.observe([call("gobidgroup_mark")], [ok]), "");
  assert.match(guide.observe([call("gobidgroup_mark")], [ok]), /sequential await/);
  assert.equal(guide.observe([call("gobidgroup_mark")], [ok]), "");
  assert.equal(guide.observe([call("edit_file", { path: "a" })], [ok]), "");
  assert.equal(guide.observe([call("edit_file", { path: "b" })], [ok]), "");
  assert.equal(guide.observe([call("edit_file", { path: "b" })], [{ ...ok, isError: true }]), "");
  assert.equal(guide.observe([call("edit_file", { path: "b" })], [ok]), "");
  assert.match(guide.observe([call("tool_invoke", { name: "edit_file", args: { path: "b" } })], [ok]), /same file sequentially/);
});

test("efficiency: simple presentation changes exclude broad tasks and continuations", () => {
  for (const text of ["cambia il colore del pulsante", "Change the button color to blue", "imposta il padding a 8px"]) {
    assert.equal(isSmallPresentationChange(text), true, text);
  }
  for (const text of ["cambia tutti i colori", "continua e cambia il colore", "refactor the color system",
    "cambia la gestione dei pagamenti", "cambia il colore con due collaboratori"]) {
    assert.equal(isSmallPresentationChange(text), false, text);
  }
});

test("tool surface: shell replaces discovery tools; fallback and exclusions remain usable", () => {
  for (const profile of [undefined, "chat"]) {
    const tools = createToolRegistry({ TALOS_HOST_PROFILE: profile, TALOS_TOOL_PROFILE: "standard" });
    for (const name of ["glob", "grep", "list_dir", "file_activity"]) {
      assert.equal(tools.isDeferred(name), true);
      assert.ok(tools.get(name));
      tools.promote(name);
      assert.ok(tools.defs().some(tool => tool.name === name));
    }
    const fallback = createToolRegistry({ TALOS_HOST_PROFILE: profile, TALOS_TOOL_PROFILE: "standard", TALOS_EXCLUDE_TOOLS: "bash,glob" });
    assert.equal(fallback.get("bash"), undefined);
    assert.equal(fallback.get("glob"), undefined);
    assert.equal(fallback.isDeferred("grep"), false);
    assert.equal(fallback.isDeferred("list_dir"), false);
  }
});

test("small edit: two provider requests complete the edit without reopening unrelated running work", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-small-edit-"));
  writeFileSync(join(cwd, "button.css"), ".button { color: red; }");
  const config = buildConfig({ cwd, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } });
  const session = Session.create(config.sessionDir, "small-edit");
  const tools = createToolRegistry({});
  const ctx = { cwd, tools, signal: new AbortController().signal, confirm: async () => true,
    sessionDir: config.sessionDir, sessionId: session.id };
  await tools.get("gobidgroup_plan")!.handler({ castle: "old", tasks: ["Migrare il database"], title: "Database" }, ctx);
  await tools.get("gobidgroup_mark")!.handler({ castle: "old", task: "T01", status: "running" }, ctx);
  const requests: CompletionRequest[] = [];
  const provider: Provider = { id: "test", models: ["test"], complete: async request => {
    requests.push(request);
    assert.ok(requests.length <= 2, "a local edit must not acquire extra plan repair rounds");
    return requests.length === 1 ? { text: "", stopReason: "tool_use", toolCalls: [call("edit_file", {
      path: "button.css", old_string: "color: red", new_string: "color: blue",
    })] } : { text: "Colore aggiornato.", stopReason: "end", toolCalls: [] };
  } };
  const events: AgentEvent[] = [];
  await runTurn({ config, session, tools, provider, env: {}, confirm: ctx.confirm },
    "cambia il colore del pulsante", event => events.push(event), ctx.signal);
  assert.equal(requests.length, 2);
  assert.match(requests[0]!.turnContext!, /Small presentation change/);
  assert.match(readFileSync(join(cwd, "button.css"), "utf8"), /color: blue/);
  assert.ok(events.some(event => event.type === "done"));
  assert.equal(GobidGroupPlanStore.open(config.sessionDir, session.id).castle("old")!.tasks[0]!.status, "running");
  const trace = readFileSync(join(config.sessionDir, "small-edit.jsonl"), "utf8")
    .split("\n").filter(line => line.startsWith('{"type":"timing"')).join("\n");
  assert.match(trace, /provider_start/);
  assert.match(trace, /tool_end/);
  assert.doesNotMatch(trace, /button.css|color: blue|cambia il colore/);
});

test("run_program: distinct files can be edited together while every permission gate is preserved", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-parallel-edits-"));
  t.after(() => disposeProgramKernels());
  const tools = createToolRegistry({});
  for (const name of ["a.txt", "b.txt"]) writeFileSync(join(cwd, name), "old");
  const confirmations: string[] = [];
  let active = 0;
  let peak = 0;
  const ctx = { cwd, tools, sessionId: "parallel-edits", signal: new AbortController().signal,
    confirm: async (action: string, detail: string) => {
      confirmations.push(`${action}:${detail}`);
      if (action === "edit_file") {
        peak = Math.max(peak, ++active);
        await new Promise(resolve => setTimeout(resolve, 10));
        active--;
      }
      return true;
    } };
  const result = await tools.get("run_program")!.handler({ code:
    "const results = await Promise.allSettled(['a.txt','b.txt'].map(path => tools.edit_file({path,old_string:'old',new_string:'new'}))); return results.map(r => r.status);",
  }, ctx);
  assert.ok(!(typeof result === "object" && result.isError));
  assert.equal(peak, 2);
  assert.equal(confirmations.filter(value => value.startsWith("edit_file:")).length, 2);
  assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "new");
  assert.equal(readFileSync(join(cwd, "b.txt"), "utf8"), "new");
});
