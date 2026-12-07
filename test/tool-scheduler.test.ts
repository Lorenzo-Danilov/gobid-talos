import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { scheduleToolCalls, toolConcurrency } from "../src/core/tool-scheduler.js";
import type { AgentEvent, Provider, Tool, ToolCallPart, ToolResultPart } from "../src/core/types.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 2));
const call = (name: string, id = name): ToolCallPart => ({ type: "tool_call", name, id, input: {} });
const tool = (name: string, handler: Tool["handler"], execution?: Tool["execution"]): Tool => ({
  name, description: name, schema: { type: "object", properties: {} }, handler, ...(execution ? { execution } : {}),
});

test("scheduler: scritture su file diversi in parallelo, sullo stesso file in ordine", async () => {
  const at = (name: string, id: string, path: string): ToolCallPart => ({ type: "tool_call", name, id, input: { path } });
  const calls = [at("edit", "a", "x.ts"), at("edit", "b", "y.ts"), at("edit", "c", "x.ts"), at("read", "d", "y.ts"), at("read", "e", "z.ts")];
  const windows: string[][] = [];
  let current: string[] = [];
  let active = 0;
  for await (const row of scheduleToolCalls(calls, {
    concurrency: 4,
    parallel: () => true,
    resource: (c) => ({ key: String(c.input["path"]), write: c.name === "edit" }),
    run: async (c) => {
      if (active++ === 0) windows.push(current = []);
      current.push(c.id);
      await pause();
      active--;
      return c.id;
    },
  })) void row;
  assert.deepEqual(windows, [["a", "b"], ["c", "d", "e"]]);
});

test("scheduler: concorrenza limitata, risultati ordinati e scritture come barriere", async () => {
  const calls = [call("read", "a"), call("read", "b"), call("write"), call("read", "c"), call("read", "d")];
  let active = 0;
  let peak = 0;
  const committed: string[] = [];
  for await (const row of scheduleToolCalls(calls, {
    concurrency: 2,
    parallel: (c) => c.name === "read",
    run: async (c) => {
      if (c.name === "write") assert.deepEqual(committed, ["a", "b"]);
      if (c.id === "c" || c.id === "d") assert.ok(committed.includes("write"));
      peak = Math.max(peak, ++active);
      await pause();
      active--;
      return c.id;
    },
  })) committed.push(row.result);
  assert.equal(peak, 2);
  assert.deepEqual(committed, ["a", "b", "write", "c", "d"]);
});

test("scheduler: drena gli handler gia' avviati anche su errore inatteso", async () => {
  let completed = false;
  await assert.rejects(async () => {
    for await (const _ of scheduleToolCalls([call("first"), call("second")], {
      concurrency: 2, parallel: () => true,
      run: async (c) => {
        if (c.name === "first") throw new Error("errore scheduler");
        await pause();
        completed = true;
      },
    })) { }
  }, /errore scheduler/);
  assert.equal(completed, true);
});

test("scheduler: configurazione finita e bounded, 1 conserva l'esecuzione seriale", () => {
  for (const [raw, expected] of [[undefined, 4], ["1", 1], ["100", 16], ["NaN", 4], ["Infinity", 4], ["0", 4], ["2.9", 2]] as const) {
    assert.equal(toolConcurrency({ TALOS_TOOL_CONCURRENCY: raw }), expected);
  }
});

async function runBatch(registry: ToolRegistry, calls: readonly ToolCallPart[], controller = new AbortController(), hook = false) {
  const root = mkdtempSync(join(tmpdir(), "talos-scheduler-"));
  const config = buildConfig({ cwd: root, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } });
  const session = Session.create(config.sessionDir, "test");
  const events: AgentEvent[] = [];
  const host = hook ? new ExtensionHost(registry, root) : undefined;
  host?.publicApi().on("tool_call", ({ toolName }) => toolName === "blocked" ? { block: true, reason: "test" } : undefined);
  host?.publicApi().on("tool_result", ({ result }) => ({ result: { ...result, output: `hook:${result.output}` } }));
  let requests = 0;
  const provider: Provider = {
    id: "scheduler", models: ["test"],
    complete: async () => ++requests === 1
      ? { text: "", toolCalls: calls, stopReason: "tool_use" }
      : { text: "Verifica conclusa.", toolCalls: [], stopReason: "end" },
  };
  await runTurn({ config, session, tools: registry, provider, env: {}, confirm: async () => true, ...(host ? { host } : {}) },
    "Esegui gli strumenti richiesti.", (event) => events.push(event), controller.signal);
  return {
    events, requests, session,
    results: session.history().flatMap((m) => m.content.filter((p): p is ToolResultPart => p.type === "tool_result")),
  };
}

test("agent: letture parallele, errori isolati e associazione call/result stabile", async () => {
  const registry = new ToolRegistry();
  let active = 0;
  let peak = 0;
  registry.register(tool("read", async () => {
    peak = Math.max(peak, ++active);
    await pause();
    active--;
    return "letto";
  }, "parallel"));
  registry.register(tool("fail", async () => { throw new Error("guasto previsto"); }, "parallel"));
  registry.register(tool("write", async () => { assert.equal(active, 0); return "scritto"; }));
  const calls = [call("read", "a"), call("fail"), call("read", "b"), call("write")];
  const h = await runBatch(registry, calls);
  assert.equal(peak, 2);
  assert.deepEqual(h.results.map((r) => r.callId), calls.map((c) => c.id));
  assert.deepEqual(h.results.map((r) => r.isError), [false, true, false, false]);
  assert.equal(h.requests, 2);
});

test("agent: stop nel batch non avvia scritture successive e chiude tutte le call", async () => {
  const registry = new ToolRegistry();
  const controller = new AbortController();
  let writes = 0;
  registry.register(tool("stop", async () => { controller.abort(); return "interruzione richiesta"; }));
  registry.register(tool("write", async () => { writes++; return "scritto"; }));
  const h = await runBatch(registry, [call("stop"), call("write", "a"), call("write", "b")], controller);
  assert.equal(writes, 0);
  assert.equal(h.requests, 1);
  assert.deepEqual(h.results.map((r) => r.callId), ["stop", "a", "b"]);
  assert.deepEqual(h.results.map((r) => r.isError), [false, true, true]);
  assert.match(h.results[1]!.output, /annullata/);
  assert.equal(h.events.some((e) => e.type === "done"), false);
});

test("agent: hook mantengono ordine, blocco e trasformazione dei risultati", async () => {
  const registry = new ToolRegistry();
  let active = 0;
  let peak = 0;
  let blockedRuns = 0;
  registry.register(tool("read", async () => {
    peak = Math.max(peak, ++active); await pause(); active--; return "letto";
  }, "parallel"));
  registry.register(tool("blocked", async () => { blockedRuns++; return "eseguito"; }, "parallel"));
  const h = await runBatch(registry, [call("read", "a"), call("read", "b"), call("blocked")], undefined, true);
  assert.equal(peak, 1);
  assert.equal(blockedRuns, 0);
  assert.ok(h.results.every((r) => r.output.startsWith("hook:")));
  assert.equal(h.results[2]?.isError, true);
});

test("agent: annotation MCP readOnlyHint non abilita il parallelismo", async () => {
  const registry = new ToolRegistry();
  let active = 0;
  let peak = 0;
  registry.register({ ...tool("remote", async () => {
    peak = Math.max(peak, ++active); await pause(); active--; return "letto";
  }), annotations: { readOnlyHint: true } });
  await runBatch(registry, [call("remote", "a"), call("remote", "b")]);
  assert.equal(peak, 1);
});
