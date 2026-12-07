import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveEvalPluginGraph } from "../src/plugins/eval-plugin-graph.js";
import { executePluginEval } from "../src/plugins/eval-runtime.js";
import { buildConfig } from "../src/core/config.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "eval-graph-"));
  const plugin = (name: string, dependencies: unknown[] = [], directory = name) => {
    const path = join(root, directory); mkdirSync(join(path, ".claude-plugin"), { recursive: true });
    mkdirSync(join(path, "skills/main"), { recursive: true });
    writeFileSync(join(path, ".claude-plugin/plugin.json"), JSON.stringify({ name, version: "1.0.0", dependencies }));
    writeFileSync(join(path, "skills/main/SKILL.md"), `---\nname: main\ndescription: ${name}\n---\n${name}`); return path;
  };
  return { root, plugin };
}
test("eval graphs close over explicit directories, share dependencies once and reject ambiguity before execution", () => {
  const f = fixture(), base = f.plugin("base"), a = f.plugin("a", [{ name: "base", version: "^1.0.0" }]), b = f.plugin("b", [{ name: "base" }]);
  assert.deepEqual(resolveEvalPluginGraph(a, f.root, [a, b, base]).map(row => row.name), ["base", "a", "b"]);
  assert.throws(() => resolveEvalPluginGraph(a, f.root, [a]), /assente/);
  assert.throws(() => resolveEvalPluginGraph(a, f.root, [base, f.plugin("base", [], "duplicate")]), /duplicata/);
  const incompatible = f.plugin("bad", [{ name: "base", version: "^2.0.0" }]);
  assert.throws(() => resolveEvalPluginGraph(a, f.root, [base, incompatible]), /incompatibile/);
  const cycle = f.plugin("cycle", [{ name: "cycle" }]);
  assert.throws(() => resolveEvalPluginGraph(cycle, f.root), /ciclico/);
});
test("both eval arm orders isolate all selected skills and plugin mock namespaces", async () => {
  const f = fixture(), a = f.plugin("a"), b = f.plugin("b");
  for (const [path, answer] of [[a, "answer-a"], [b, "answer-b"]]) {
    mkdirSync(join(path!, "evals/mocks/api"), { recursive: true });
    writeFileSync(join(path!, "evals/mocks/api/read.md"), `---\ntype: fixed\n---\n${answer}`);
  }
  const config = buildConfig({ cwd: f.root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  const testCase = { name: "graph", directory: f.root, plugins: [a, b], prompt: "Run fixture", execution: { max_turns: 4 }, graders: [], runs: 1 };
  const signal = new AbortController().signal;
  for (const order of [["with", "without"], ["without", "with"]] as const) for (const arm of order) {
    let turns = 0; const systems: string[] = [];
    const provider = { id: "fixture", models: [], complete: async (request: { system: string }) => {
      systems.push(request.system); turns++;
      return arm === "with" && turns < 3
        ? { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: String(turns), name: `mcp__plugin.${turns === 1 ? "a" : "b"}.api__read`, input: {} }] }
        : { text: "Done", stopReason: "end" as const, toolCalls: [] };
    } };
    const result = await executePluginEval(a, testCase, arm, { config, provider }, signal, []);
    assert.equal(result.error, undefined);
    if (arm === "with") {
      assert.match(systems[0]!, /a:main/); assert.match(systems[0]!, /b:main/);
      assert.deepEqual(result.mock_calls.map(call => (call as { output: string }).output.trim()), ["answer-a", "answer-b"]);
    } else { assert.doesNotMatch(systems[0]!, /a:main|b:main/); assert.equal(result.mock_calls.length, 0); }
  }
});

test("eval refuses a package changed after graph review before making model calls", async () => {
  const { pluginDigest } = await import("../src/plugins/files.js");
  const f = fixture(), root = f.plugin("reviewed"), expectedPlugins = [{ root, digest: pluginDigest(root) }];
  writeFileSync(join(root, "skills/main/SKILL.md"), "Changed after consent");
  let calls = 0;
  const provider = { id: "fixture", models: [], complete: async () => { calls++; return { text: "Done", toolCalls: [], stopReason: "end" as const }; } };
  const config = buildConfig({ cwd: f.root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  await assert.rejects(executePluginEval(root, { name: "review", directory: f.root, prompt: "Fixture", execution: {}, graders: [], runs: 1 }, "with", { config, provider }, new AbortController().signal, [], { expectedPlugins }), /cambiato dopo la conferma/);
  assert.equal(calls, 0);
});

test("a running eval reads reviewed skill copies even when the original source changes during a model request", async () => {
  const f = fixture(), root = f.plugin("frozen"), original = join(root, "skills/main/SKILL.md");
  let turns = 0;
  const provider = { id: "fixture", models: [], complete: async () => {
    turns++;
    if (turns === 1) {
      writeFileSync(original, "---\nname: main\ndescription: Changed\n---\nUNREVIEWED SOURCE");
      return { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "skill", name: "skill_invoke", input: { name: "frozen:main" } }] };
    }
    return { text: "Done", stopReason: "end" as const, toolCalls: [] };
  } };
  const config = buildConfig({ cwd: f.root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  const result = await executePluginEval(root, { name: "copy", directory: f.root, prompt: "Invoke the skill", execution: { allowed_tools: ["Skill"], max_turns: 3 }, graders: [], runs: 1 }, "with", { config, provider }, new AbortController().signal, []);
  assert.equal(result.error, undefined); assert.doesNotMatch(result.trace, /UNREVIEWED SOURCE/);
  const outputs = result.trace.split("\n").flatMap(line => JSON.parse(line).content ?? []).filter((part: { type: string }) => part.type === "tool_result");
  assert.equal(outputs.length, 1); assert.notEqual(outputs[0].isError, true); assert.match(outputs[0].output, /frozen/);
});

test("eval dependency provenance comes from the enclosing reviewed local marketplace", async () => {
  const { readFileSync } = await import("node:fs");
  const f = fixture(), base = f.plugin("base"), consumer = f.plugin("consumer", [{ name: "base", marketplace: "company", version: "^1.0.0" }]);
  mkdirSync(join(f.root, ".claude-plugin"));
  const file = join(f.root, ".claude-plugin/marketplace.json");
  writeFileSync(file, JSON.stringify({ name: "company", plugins: [{ name: "base", source: "./base" }] }));
  const graph = resolveEvalPluginGraph(consumer, f.root, [base, consumer]);
  assert.equal(graph[0]!.evalMarketplace?.file, file); assert.equal(graph[0]!.evalMarketplace?.name, "company");
  const previous = graph[0]!.evalMarketplace!.digest;
  const { pluginDigest } = await import("../src/plugins/files.js");
  const expectedPlugins = graph.map(plugin => ({ root: plugin.root, digest: pluginDigest(plugin.root), ...(plugin.evalMarketplace ? { marketplace: plugin.evalMarketplace } : {}) }));
  const catalog = JSON.parse(readFileSync(file, "utf8")); catalog.description = "Changed during consent"; writeFileSync(file, JSON.stringify(catalog));
  assert.notEqual(resolveEvalPluginGraph(consumer, f.root, [base, consumer])[0]!.evalMarketplace!.digest, previous);
  let calls = 0;
  const provider = { id: "fixture", models: [], complete: async () => { calls++; return { text: "Done", toolCalls: [], stopReason: "end" as const }; } };
  const config = buildConfig({ cwd: f.root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  await assert.rejects(executePluginEval(consumer, { name: "catalog", directory: f.root, plugins: [base, consumer], prompt: "Fixture", execution: {}, graders: [], runs: 1 }, "with", { provider, config }, new AbortController().signal, [], { expectedPlugins }), /cambiato dopo la conferma/); assert.equal(calls, 0);
  catalog.plugins[0].source = "./consumer"; writeFileSync(file, JSON.stringify(catalog));
  assert.throws(() => resolveEvalPluginGraph(consumer, f.root, [base, consumer]), /non corrisponde/);
  catalog.plugins[0].source = "https://example.invalid/base.git"; writeFileSync(file, JSON.stringify(catalog));
  assert.throws(() => resolveEvalPluginGraph(consumer, f.root, [base, consumer]), /directory locale/);
});

test("multi-plugin evals isolate per-plugin stores and do not forward parent credentials to command hooks", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const f = fixture(), a = f.plugin("a"), b = f.plugin("b"), original = process.env.TALOS_EVAL_PARENT_SECRET;
  process.env.TALOS_EVAL_PARENT_SECRET = "parent-private-sentinel";
  for (const [path, name] of [[a, "a"], [b, "b"]]) {
    mkdirSync(join(path!, "hooks"));
    writeFileSync(join(path!, "hooks/store.mjs"), `export function register(on){on('turn.start',async($)=>{if(await $.store.get('owner')!==undefined)throw Error('Store reused');await $.store.set('owner',${JSON.stringify(name)});});}`);
    writeFileSync(join(path!, "hooks/hooks.json"), JSON.stringify({ modules: ["./store.mjs"], hooks: { SessionStart: [{ hooks: [{ type: "command", command: process.execPath, args: ["-e", `console.log(JSON.stringify({additionalContext:'HOOK ${name} '+(process.env.TALOS_EVAL_PARENT_SECRET||'clean')}))`] }] }] } }));
  }
  const systems: string[] = [], provider = { id: "fixture", models: [], complete: async (request: { system: string }) => { systems.push(request.system); return { text: "Done", toolCalls: [], stopReason: "end" as const }; } };
  const config = buildConfig({ cwd: f.root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  const testCase = { name: "stores", directory: f.root, plugins: [a, b], prompt: "Fixture", execution: {}, graders: [], runs: 1 };
  try {
    for (const arm of ["without", "with", "without", "with"] as const) {
      const result = await executePluginEval(a, testCase, arm, { provider, config }, new AbortController().signal, []);
      assert.equal(result.error, undefined); assert.doesNotMatch(systems.at(-1)!, /parent-private-sentinel/);
      const root = join(result.workspace, "..", "plugin-data");
      if (arm === "with") {
        assert.match(systems.at(-1)!, /HOOK a clean/); assert.match(systems.at(-1)!, /HOOK b clean/);
        assert.equal(JSON.parse(readFileSync(join(root, "a/mod-store.json"), "utf8")).owner, "a");
        assert.equal(JSON.parse(readFileSync(join(root, "b/mod-store.json"), "utf8")).owner, "b");
      } else { assert.equal(existsSync(root), false); assert.doesNotMatch(systems.at(-1)!, /HOOK [ab] clean/); }
    }
  } finally { if (original === undefined) delete process.env.TALOS_EVAL_PARENT_SECRET; else process.env.TALOS_EVAL_PARENT_SECRET = original; }
});
