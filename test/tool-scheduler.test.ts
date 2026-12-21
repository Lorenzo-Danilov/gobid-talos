import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { runsConcurrently, toolResource } from "../src/core/tool-plan.js";
import { WHOLE_WORKSPACE, scheduleToolCalls, toolConcurrency } from "../src/core/tool-scheduler.js";
import type { AgentEvent, Provider, Tool, ToolCallPart, ToolResultPart } from "../src/core/types.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { bashTool, editTool, grepTool, readTool, webFetchTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 2));
const call = (name: string, id = name): ToolCallPart => ({ type: "tool_call", name, id, input: {} });
const tool = (name: string, handler: Tool["handler"], execution?: Tool["execution"]): Tool => ({
  name, description: name, schema: { type: "object", properties: {} }, handler, ...(execution ? { execution } : {}),
});

test("scheduler: scritture su file diversi in parallelo, sullo stesso file in ordine", async () => {
  const at = (name: string, id: string, path: string): ToolCallPart => ({ type: "tool_call", name, id, input: { path } });
  const calls = [at("edit", "a", "x.ts"), at("edit", "b", "y.ts"), at("edit", "c", "x.ts"), at("read", "d", "y.ts"), at("read", "e", "z.ts")];
  const running = new Set<string>(), finished: string[] = [], overlaps: string[] = [];
  for await (const row of scheduleToolCalls(calls, {
    concurrency: 4,
    parallel: () => true,
    resource: (c) => ({ key: String(c.input["path"]), write: c.name === "edit" }),
    run: async (c) => {
      if (c.id === "c") assert.ok(finished.includes("a"));
      if (c.id === "d") assert.ok(finished.includes("b"));
      for (const other of running) overlaps.push(`${other}${c.id}`);
      running.add(c.id);
      await pause();
      running.delete(c.id);
      finished.push(c.id);
      return c.id;
    },
  })) void row;
  assert.ok(overlaps.includes("ab"), "file diversi insieme");
  assert.ok(!overlaps.includes("ac") && !overlaps.includes("bd"), "stesso file mai insieme");
});

test("scheduler: una chiamata lenta non ferma le altre, i risultati restano in ordine", async () => {
  const gates = new Map<string, () => void>(), started: string[] = [], yielded: string[] = [];
  const consume = (async () => {
    for await (const row of scheduleToolCalls(["a", "b", "c", "d", "e"].map((id) => call("read", id)), {
      concurrency: 2, parallel: () => true,
      run: (c) => { started.push(c.id); return new Promise<string>((resolve) => gates.set(c.id, () => resolve(c.id))); },
    })) yielded.push(row.result);
  })();
  await pause();
  assert.deepEqual(started, ["a", "b"]);
  for (const id of ["b", "c", "d"]) { gates.get(id)!(); await pause(); }
  assert.deepEqual(started, ["a", "b", "c", "d", "e"], "a e' ancora in corso ma le altre sono partite");
  assert.deepEqual(yielded, []);
  gates.get("a")!(); gates.get("e")!();
  await consume;
  assert.deepEqual(yielded, ["a", "b", "c", "d", "e"]);
});

test("scheduler: una lettura larga aspetta le scritture in corso e viceversa", async () => {
  const running = new Set<string>();
  for await (const row of scheduleToolCalls([call("edit", "a"), call("grep", "b"), call("edit", "c"), call("grep", "d"), call("grep", "e")], {
    concurrency: 4, parallel: () => true,
    resource: (c) => c.name === "edit" ? { key: `/x/${c.id}`, write: true } : { key: WHOLE_WORKSPACE, write: false },
    run: async (c) => {
      assert.ok(c.name === "edit" ? running.size === 0 : [...running].every((id) => id === "d" || id === "e"), `${c.id} con ${[...running]}`);
      running.add(c.id); await pause(); running.delete(c.id);
    },
  })) void row;
});

test("scheduler: dopo un errore o un'uscita anticipata non parte altro e quello in corso finisce", async () => {
  for (const early of [false, true]) {
    const started: string[] = [], finished: string[] = [];
    const consume = async () => {
      for await (const row of scheduleToolCalls(["a", "b", "c", "d"].map((id) => call("read", id)), {
        concurrency: 2, parallel: () => true,
        run: async (c) => {
          started.push(c.id);
          if (c.id === "a" && !early) throw new Error("guasto");
          await new Promise((resolve) => setTimeout(resolve, c.id === "a" ? 1 : 15));
          finished.push(c.id);
        },
      })) { void row; if (early) break; }
    };
    if (early) await consume(); else await assert.rejects(consume, /guasto/);
    const seen = [...started];
    assert.deepEqual([...finished].sort(), started.filter((id) => early || id !== "a"));
    assert.ok(!started.includes("d"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(started, seen);
  }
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

test("agent: il piano di esecuzione vede il file e il comando anche dentro execute", () => {
  const registry = new ToolRegistry();
  for (const item of [bashTool, editTool, grepTool, readTool, webFetchTool]) registry.register(item);
  const lookup = (name: string) => registry.get(name);
  const execute = (name: string, args: unknown): ToolCallPart => ({ type: "tool_call", id: name, name: "execute", input: { mode: "call", tool: name, args } });
  const resource = (c: ToolCallPart) => toolResource(c, lookup, "/lavoro");
  assert.deepEqual(resource(execute("edit_file", { path: "a.ts" })), { key: "/lavoro/a.ts", write: true });
  assert.deepEqual(resource(execute("edit_file", { path: "./x/../a.ts" })), resource(execute("edit_file", { path: "a.ts" })));
  assert.deepEqual(resource(execute("read_file", { path: "a.ts" })), { key: "/lavoro/a.ts", write: false });
  assert.deepEqual(resource(execute("edit_file", {})), { key: WHOLE_WORKSPACE, write: true });
  assert.deepEqual(resource(execute("grep", { path: "src" })), { key: WHOLE_WORKSPACE, write: false });
  assert.equal(runsConcurrently(execute("bash", { command: "rg pippo src | head" }), lookup), true);
  assert.equal(runsConcurrently(execute("bash", { command: "npm test" }), lookup), false);
  assert.equal(runsConcurrently(execute("bash", "rg pippo"), lookup), false);
  assert.equal(runsConcurrently(execute("web_fetch", { url: "https://e.it" }), lookup), true);
  assert.equal(runsConcurrently(execute("web_fetch", { url: "https://e.it", structured: true, method: "POST" }), lookup), false);
  assert.equal(runsConcurrently(call("ignoto"), lookup), false);
});

test("agent: quattro ricerche da shell girano insieme, un comando che scrive resta solo", async () => {
  const registry = new ToolRegistry();
  let active = 0, peak = 0;
  registry.register({ ...bashTool, handler: async (input) => {
    const writes = String(input["command"]).startsWith("npm");
    if (writes) assert.equal(active, 0);
    peak = Math.max(peak, ++active); await pause(); active--;
    return "ok";
  } });
  const shell = (id: string, command: string): ToolCallPart => ({ type: "tool_call", id, name: "bash", input: { command } });
  const h = await runBatch(registry, [shell("a", "rg uno src"), shell("b", "rg due src"), shell("c", "git status --short"), shell("d", "ls -la"), shell("e", "npm run build"), shell("f", "cat x")]);
  assert.equal(peak, 4);
  assert.deepEqual(h.results.map((r) => r.callId), ["a", "b", "c", "d", "e", "f"]);
  assert.ok(h.results.every((r) => !r.isError));
});
