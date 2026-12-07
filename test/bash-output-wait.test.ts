import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backgroundManager } from "../src/core/background.js";
import { buildConfig } from "../src/core/config.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { Session } from "../src/core/session.js";
import { createUserInbox } from "../src/core/user-inbox.js";
import { bashOutputTool } from "../src/tools/builtin.js";
import { disposeProgramKernels } from "../src/tools/program.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import type { AgentEvent, Provider, ToolContext } from "../src/core/types.js";

const context = (): ToolContext => ({ cwd: process.cwd(), signal: new AbortController().signal, confirm: async () => true });
const read = async (input: Record<string, unknown>, ctx = context()) => normalizeMcpToolResult(await bashOutputTool.handler(input, ctx));

test("bash_output: waits for completion, not intermediate output or sibling completion", async t => {
  const task = backgroundManager.createTask("slow check");
  const sibling = backgroundManager.createTask("other check");
  t.after(() => backgroundManager.finishTask(task.id, "killed"));
  let returned = false;
  const pending = read({ id: task.id }).then(result => { returned = true; return result; });
  backgroundManager.appendOutput(task.id, "progress\n");
  backgroundManager.finishTask(sibling.id, "done", 0);
  await delay(25);
  assert.equal(returned, false, "running output must not trigger another provider round");
  backgroundManager.appendOutput(task.id, "verified\n");
  backgroundManager.finishTask(task.id, "done", 0);
  const result = await pending;
  assert.match(textFromMcpToolResult(result), /done.*uscita 0/);
  assert.match(textFromMcpToolResult(result), /verified/);
});

test("bash_output: explicit snapshots and timeouts do not terminate the process", async t => {
  const task = backgroundManager.createTask("persistent server");
  t.after(() => backgroundManager.finishTask(task.id, "killed"));
  assert.match(textFromMcpToolResult(await read({ id: task.id, wait: false })), /\[running\]/);
  assert.match(textFromMcpToolResult(await read({ id: task.id, timeout_seconds: 0.01 })), /\[running\]/);
  assert.equal(task.status, "running");
});

test("bash_output: without timeout_seconds the wait is capped and says how to continue", async t => {
  const task = backgroundManager.createTask("dev server");
  t.after(() => backgroundManager.finishTask(task.id, "killed"));
  const started = Date.now();
  const result = await read({ id: task.id }, { ...context(), env: { TALOS_BASH_OUTPUT_MAX_WAIT_S: "0.05" } });
  assert.ok(Date.now() - started < 5_000, "the default wait must end on its own");
  assert.match(textFromMcpToolResult(result), /\[running\]/);
  assert.match(textFromMcpToolResult(result), /ancora in esecuzione dopo .*s di attesa: richiama bash_output/);
  assert.equal(task.status, "running", "the cap ends the wait, never the process");
  assert.doesNotMatch(textFromMcpToolResult(await read({ id: task.id, timeout_seconds: 0.01 })), /ancora in esecuzione dopo/);
});

test("bash_output: cancellation interrupts the wait without killing detached work", async t => {
  const task = backgroundManager.createTask("detached check");
  t.after(() => backgroundManager.finishTask(task.id, "killed"));
  const controller = new AbortController();
  const pending = read({ id: task.id }, { ...context(), signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(task.status, "running");
});

for (const status of ["failed", "killed"] as const) {
  test(`bash_output: ${status} wakes the waiter with an error`, async () => {
    const task = backgroundManager.createTask("failing check");
    const pending = read({ id: task.id });
    backgroundManager.finishTask(task.id, status, status === "failed" ? 7 : undefined);
    const result = await pending;
    assert.equal(result.isError, true);
    assert.match(textFromMcpToolResult(result), new RegExp(status));
  });
}

test("bash_output: new user input releases the wait while the task keeps running", async t => {
  const task = backgroundManager.createTask("long check");
  t.after(() => backgroundManager.finishTask(task.id, "killed"));
  let interrupted = false;
  const pending = read({ id: task.id }, { ...context(), waitInterrupted: () => interrupted });
  interrupted = true;
  assert.match(textFromMcpToolResult(await pending), /\[running\]/);
  assert.equal(task.status, "running");
});

for (const mode of ["direct", "call", "program"] as const) {
  for (const steering of [false, true]) {
    test(`agent: ${mode} wait resumes only on ${steering ? "user input" : "completion"}, without provider polling`, async t => {
      const cwd = mkdtempSync(join(tmpdir(), "talos-polling-"));
      const task = backgroundManager.createTask("slow validation");
      backgroundManager.markDetached(task.id);
      let timer: ReturnType<typeof setTimeout> | undefined;
      t.after(() => {
        clearTimeout(timer);
        backgroundManager.finishTask(task.id, "killed");
        disposeProgramKernels();
        rmSync(cwd, { recursive: true, force: true });
      });
      const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_NO_SKILLS: "1",
        TALOS_SESSION_DIR: join(cwd, "sessions"), TALOS_TOOL_PROFILE: mode === "direct" ? "standard" : "compact" };
      const config = buildConfig({ cwd, env });
      const session = Session.create(config.sessionDir, "wait-regression");
      const tools = createToolRegistry(env);
      const inbox = createUserInbox();
      const events: AgentEvent[] = [];
      let requests = 0;
      const provider: Provider = { id: "test", models: ["test"], complete: async request => {
        requests++;
        assert.ok(requests <= 2, "waiting must not generate repeated provider calls");
        if (requests === 1) {
          const input = mode === "direct" ? { id: task.id }
            : mode === "call" ? { mode, revision: tools.revision, tool: "bash_output", args: { id: task.id } }
            : { mode, revision: tools.revision, code: `return await tools.bash_output({id:'${task.id}'});` };
          return { text: "", stopReason: "tool_use", toolCalls: [
            { type: "tool_call", id: "wait", name: mode === "direct" ? "bash_output" : "execute", input },
          ] };
        }
        if (steering) {
          assert.equal(task.status, "running");
          assert.match(JSON.stringify(request.messages), /Lascia il processo attivo/);
        } else {
          assert.equal(task.status, "done", "the provider must not run while the tool is pending");
          assert.match(JSON.stringify(request.messages), /final-validation/);
        }
        return { text: "Ricevuto.", stopReason: "end", toolCalls: [] };
      } };
      await runTurn({ config, session, tools, provider, env, inbox, confirm: async () => true },
        "Attendi il risultato del controllo in corso.", event => {
          events.push(event);
          if (event.type === "tool_call" && event.call.name === "bash_output") {
            timer = setTimeout(() => {
              assert.equal(requests, 1, "no model call may occur during the wait");
              if (steering) inbox.push("Lascia il processo attivo e rispondimi ora.");
              else {
                backgroundManager.appendOutput(task.id, "final-validation");
                backgroundManager.finishTask(task.id, "done", 0);
              }
            }, 50);
          }
        }, new AbortController().signal);
      assert.equal(requests, 2);
      assert.ok(events.some(event => event.type === "done"));
      assert.ok(!events.some(event => event.type === "error"), JSON.stringify(events.filter(event => event.type === "error")));
    });
  }
}
