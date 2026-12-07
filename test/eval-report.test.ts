import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summarizeEvals, renderEvalReport } from "../src/plugins/eval-report.js";
import { runEvalReportCommand } from "../src/plugins/eval-report-cli.js";
import { renderEvalHtml } from "../src/plugins/eval-report-html.js";
import { runEvalSuite, type EvalArmResult, type EvalCase } from "../src/plugins/evals.js";
import { registerPluginEvalTools } from "../src/tools/plugin-evals.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { buildConfig } from "../src/core/config.js";

const run = (name: string, score: number, arm: "with" | "without" = "with"): EvalArmResult => ({ case: name, score, arm, run: 0, model: "fixture/model", verdicts: [{ name: "answer", passed: score === 1, weight: 2 }] });
test("HTML exports untrusted output as text and visibly distinguishes unfinished suites", () => {
  const html = renderEvalHtml([{ ...run("<script>alert(1)</script>", 1), error: '<img src=x onerror="alert(1)">' }], 1, "cancelled");
  assert.match(html, /INCOMPLETE · cancelled/); assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script|<img|onerror="/); assert.match(html, /Content-Security-Policy/);
  assert.match(html, /Cost unavailable/);
});
test("CI evaluates each case, keeps baseline delta and never accepts empty or failed runs", () => {
  const results = [run("strong", 1), run("weak", 0.5), run("weak", 0.25, "without")];
  const summary = summarizeEvals(results, 0.75);
  assert.equal(summary.exitCode, 1); assert.equal(summary.cases[1]?.delta, 0.25);
  assert.equal(summarizeEvals([], 0).exitCode, 1);
  assert.equal(summarizeEvals([{ ...run("error", 1), error: "provider failure" }], 0).exitCode, 1);
  assert.equal(summarizeEvals([run("baseline-only", 1, "without")], 0).exitCode, 1);
  assert.throws(() => summarizeEvals(results, NaN));
  assert.match(renderEvalReport(results), /fixture\/model/); assert.match(renderEvalReport(results), /weight 2/);
});
test("saved report CLI returns distinct success, failure and invalid-input codes", () => {
  const file = join(mkdtempSync(join(tmpdir(), "eval-report-")), "result.json");
  writeFileSync(file, JSON.stringify({ results: [run("case", 0.75)] }));
  assert.equal(runEvalReportCommand([file], () => {}), 1);
  assert.equal(runEvalReportCommand([file, "--threshold", "0.5"], () => {}), 0);
  assert.equal(runEvalReportCommand([file, "--threshold", "invalid"], () => {}), 2);
  writeFileSync(file, "{}"); assert.equal(runEvalReportCommand([file], () => {}), 2);
  writeFileSync(file, JSON.stringify({ status: "cancelled", results: [run("case", 1)] }));
  assert.equal(runEvalReportCommand([file], () => {}), 1);
});
test("a cancelled real eval tool preserves completed runs in a report that CI rejects", async () => {
  const root = mkdtempSync(join(tmpdir(), "eval-cancel-report-")), env = { ...process.env, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1" };
  mkdirSync(join(root, ".claude-plugin")); writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"report-fixture"}');
  mkdirSync(join(root, "evals/case"), { recursive: true });
  writeFileSync(join(root, "evals/case/prompt.md"), "---\nruns: 2\n---\nSay yes");
  writeFileSync(join(root, "evals/case/case.yaml"), 'schema_version: "1.1"\ngraders:\n  - name: answer\n    type: regex\n    pattern: yes\n    weight: 1\n');
  const controller = new AbortController(); let calls = 0;
  const provider = { id: "fixture", models: [], complete: async () => { if (++calls === 2) controller.abort(); return { text: "yes", stopReason: "end" as const, toolCalls: [] }; } };
  const tools = new ToolRegistry(), config = buildConfig({ cwd: root, env });
  registerPluginEvalTools(tools, env, () => ({ config, provider }));
  await assert.rejects(tools.get("plugin_eval")!.handler({ action: "run", path: root, baseline: false }, { cwd: root, env, tools, signal: controller.signal, confirm: async () => true }));
  const directory = join(root, "config/eval-results"), file = readdirSync(directory).find(name => name.endsWith(".json"))!;
  const report = JSON.parse(readFileSync(join(directory, file), "utf8"));
  assert.equal(report.status, "cancelled"); assert.ok(report.results.length >= 1);
  assert.equal(report.results[0].score, 1); assert.equal(report.passed, false);
  assert.equal(runEvalReportCommand([join(directory, file)], () => {}), 1);
});
test("execution errors remain failed observations and do not discard later cases", async () => {
  const cases: EvalCase[] = ["broken", "good"].map(name => ({ name, directory: tmpdir(), prompt: "test", execution: {}, graders: [{ name: "answer", type: "regex", pattern: "yes", weight: 1 }], runs: 1 }));
  const results = await runEvalSuite(cases, async item => {
    if (item.name === "broken") throw new Error("fixture failure");
    return { last_message: "yes", trace: "", files: [], tools: [], mock_calls: [], workspace: tmpdir(), model: "fixture/model" };
  }, { signal: new AbortController().signal, baseline: false });
  assert.equal(results.length, 2); assert.equal(results[0]?.score, 0); assert.equal(results[1]?.score, 1);
  assert.match(results[0]?.error ?? "", /fixture failure/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(runEvalSuite(cases, async () => { throw new Error("unused"); }, { signal: controller.signal }));
});
test("two-arm scoring excludes skill indicators symmetrically, with all-excluded and explicit-both exceptions", async () => {
  const testCase: EvalCase = { name: "skill", directory: tmpdir(), prompt: "test", execution: {}, runs: 1, graders: [
    { name: "skill", type: "tool_used", tool: "Skill", weight: 9 }, { name: "answer", type: "regex", pattern: "yes", weight: 1 },
  ] };
  const execute = async () => ({ last_message: "yes", trace: "", files: [], tools: [], mock_calls: [], workspace: tmpdir() });
  const options = { signal: new AbortController().signal };
  const results = await runEvalSuite([testCase], execute, options);
  assert.deepEqual(results.map(result => result.score), [1, 1]);
  assert.equal(results[0]?.verdicts[0]?.scored, false);
  assert.equal(results[1]?.verdicts.length, 1);
  const only = await runEvalSuite([{ ...testCase, graders: testCase.graders.slice(0, 1) }], execute, options);
  assert.deepEqual(only.map(result => result.score), [0, 0]);
  assert.equal(only[0]?.verdicts[0]?.scored, true);
  const single = await runEvalSuite([testCase], execute, { ...options, baseline: false });
  assert.equal(single[0]?.score, 0.1);
  const both = await runEvalSuite([{ ...testCase, graders: [{ ...testCase.graders[0]!, arm: "both", min: 0, max: 0 }, testCase.graders[1]!] }], execute, options);
  assert.deepEqual(both.map(result => result.score), [1, 1]);
});
