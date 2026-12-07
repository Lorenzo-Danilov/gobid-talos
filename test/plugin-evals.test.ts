import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEvalCases, gradeEval, runEvalSuite, type EvalObservation } from "../src/plugins/evals.js";
import { executePluginEval } from "../src/plugins/eval-runtime.js";
import { buildConfig } from "../src/core/config.js";

test("eval suites load Claude layouts and compute weighted plugin and no-plugin arms", async () => {
  const root = mkdtempSync(join(tmpdir(), "eval-suite-")), dir = join(root, "case"); mkdirSync(join(dir, "graders"), { recursive: true });
  writeFileSync(join(dir, "prompt.md"), "---\nname: greeting\nruns: 1\nallowed_tools: [Read]\n---\nSay hello");
  writeFileSync(join(dir, "graders/answer.md"), "---\ntype: regex\npattern: hello\nweight: 2\n---\n");
  writeFileSync(join(dir, "graders/order.md"), "---\ntype: tool_order\nbefore: Read\nafter: Write\n---\n");
  const cases = loadEvalCases(root); assert.equal(cases.length, 1);
  const observation: EvalObservation = { workspace: root, last_message: "hello", trace: "", files: ["out.txt"], mock_calls: [], tools: [{ name: "Read", input: {} }, { name: "Write", input: {} }] };
  const results = await runEvalSuite(cases, async (_test, arm) => ({ ...observation, last_message: arm === "with" ? "hello" : "missing" }), { signal: new AbortController().signal });
  assert.equal(results[0]?.score, 1); assert.equal(results[1]?.score, 1 / 3);
  assert.equal((await gradeEval({ name: "file", type: "file_exists", weight: 1, path: "*.txt" }, observation)).passed, true);
  let votes = 0; assert.equal((await gradeEval({ name: "judge", type: "llm", weight: 1, criteria: "Correct" }, observation, async () => ++votes !== 1)).passed, true);
});
test("eval runtime makes actual model turns in separate workspaces without reusing the parent history", async () => {
  const root = mkdtempSync(join(tmpdir(), "eval-model-")); mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "skills/greet"), { recursive: true });
  writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"greeting"}'); writeFileSync(join(root, "skills/greet/SKILL.md"), "---\nname: greet\ndescription: Say hello\n---\nSay hello");
  const config = buildConfig({ cwd: root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  const systems: string[] = [];
  const provider = { id: "fixture", models: [], complete: async (request: { system: string }) => { systems.push(request.system); return { text: "hello", toolCalls: [], stopReason: "end" as const }; } };
  const testCase = { name: "hello", directory: root, prompt: "Say hello", execution: { max_turns: 2 }, graders: [{ name: "hello", type: "regex", pattern: "hello", weight: 1 }], runs: 1 };
  const withPlugin = await executePluginEval(root, testCase, "with", { config, provider }, new AbortController().signal, []);
  const withoutPlugin = await executePluginEval(root, testCase, "without", { config, provider }, new AbortController().signal, []);
  assert.equal(withPlugin.last_message, "hello"); assert.notEqual(withPlugin.workspace, withoutPlugin.workspace);
  assert.match(systems[0]!, /greeting:greet/); assert.doesNotMatch(systems[1]!, /greeting:greet/);
});
