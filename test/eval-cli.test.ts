import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runPluginEvalCommand } from "../src/plugins/eval-cli.js";
import { buildConfig } from "../src/core/config.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "eval-cli-"));
  mkdirSync(join(root, ".claude-plugin")); writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"cli-fixture"}');
  mkdirSync(join(root, "evals/case"), { recursive: true });
  writeFileSync(join(root, "evals/case/prompt.md"), "Say yes");
  writeFileSync(join(root, "evals/case/case.yaml"), 'schema_version: "1.1"\ngraders:\n  - name: answer\n    type: regex\n    pattern: yes\n    weight: 1\n');
  const env = { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONFIG_DIR: join(root, "config") };
  const config = buildConfig({ cwd: root, env });
  return { root, env, config };
}
test("CLI validates suites without providers and rejects execution without explicit consent", async () => {
  const { root, env } = fixture(), signal = new AbortController().signal; let resolved = 0;
  const base = () => { resolved++; throw new Error("must not resolve"); };
  const output: string[] = [];
  assert.equal(await runPluginEvalCommand([root, "--list"], env, text => output.push(text), signal, base), 0);
  assert.equal(JSON.parse(output[0]!)[0].name, "case");
  assert.equal(await runPluginEvalCommand([root], env, () => {}, signal, base), 2);
  for (const args of [["--runs", "0"], ["--threshold", "NaN"], ["--unknown"], ["--yes", "--yes"]]) assert.equal(await runPluginEvalCommand([root, ...args], env, () => {}, signal, base), 2);
  assert.equal(resolved, 0);
});
test("CLI runs the actual isolated eval and returns score failure independently of model completion", async () => {
  const { root, env, config } = fixture(), signal = new AbortController().signal;
  let answer = "yes", calls = 0; const selected: (string | undefined)[] = [], output: string[] = [];
  const provider = { id: "fixture", models: [], complete: async () => { calls++; return { text: answer, toolCalls: [], stopReason: "end" as const, usage: { inputTokens: 3, outputTokens: 1, costUsd: 0.01 } }; } };
  const base = (model?: string) => { selected.push(model); return { provider, config: { ...config, model: model ?? "fixture-model" } }; };
  const args = [root, "--yes", "--runs", "1", "--no-baseline", "--model", "chosen-model"];
  assert.equal(await runPluginEvalCommand(args, env, text => output.push(text), signal, base), 0);
  assert.equal(calls, 1); assert.equal(selected[0], "chosen-model");
  const report = JSON.parse(output[0]!); assert.equal(report.results[0].model, "chosen-model"); assert.equal(report.results[0].usage[0].usage.costUsd, 0.01);
  answer = "no"; assert.equal(await runPluginEvalCommand(args, env, () => {}, signal, base), 1);
  const controller = new AbortController(); controller.abort();
  assert.equal(await runPluginEvalCommand(args, env, () => {}, controller.signal, base), 130);
});
