import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { evalHistory, normalizeEvalContext, prepareEvalContext } from "../src/plugins/eval-context.js";
import { executePluginEval } from "../src/plugins/eval-runtime.js";
import { sandboxBackend } from "../src/core/sandbox.js";
import { buildConfig } from "../src/core/config.js";
import type { CompletionRequest } from "../src/core/types.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "eval-context-")), directory = join(root, "case"), workspace = join(root, "run/workspace");
  mkdirSync(directory); mkdirSync(workspace, { recursive: true });
  return { root, directory, workspace, run: join(root, "run"), test: { name: "context", directory, prompt: "Test", execution: {}, graders: [], runs: 1 } };
}
test("eval history preserves matched tool messages and rejects malformed conversations", () => {
  const f = fixture(), file = join(f.directory, "history.jsonl");
  writeFileSync(file, [
    { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "read", name: "Read", input: { path: "a" } }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "read", content: "a contents" }] } },
  ].map(row => JSON.stringify(row)).join("\n"));
  assert.equal(evalHistory(file)[0]?.content[0]?.type, "tool_call");
  assert.equal(evalHistory(file)[1]?.content[0]?.type, "tool_result");
  writeFileSync(file, '{"role":"assistant","content":[{"type":"tool_use","id":"pending","name":"Read","input":{}}]}');
  assert.throws(() => evalHistory(file), /senza risultato/);
  writeFileSync(file, "invalid"); assert.throws(() => evalHistory(file));
  assert.throws(() => normalizeEvalContext({ add_dirs: [false] }));
});
test("eval fixtures are bounded snapshots and reject traversal and symlinks", async () => {
  const f = fixture(); mkdirSync(join(f.directory, "resources")); writeFileSync(join(f.directory, "resources/a.txt"), "fixture");
  const prepared = await prepareEvalContext({ ...f.test, context: { add_dirs: ["resources"] } }, f.run, f.workspace, new AbortController().signal, false);
  assert.equal(readFileSync(join(prepared.roots[0]!, "a.txt"), "utf8"), "fixture");
  writeFileSync(join(prepared.roots[0]!, "a.txt"), "snapshot"); assert.equal(readFileSync(join(f.directory, "resources/a.txt"), "utf8"), "fixture");
  await assert.rejects(prepareEvalContext({ ...f.test, context: { add_dirs: ["../../"] } }, f.run, f.workspace, new AbortController().signal, false), /esterno/);
  symlinkSync(f.workspace, join(f.directory, "resources/escape"));
  await assert.rejects(prepareEvalContext({ ...f.test, context: { add_dirs: ["resources"] } }, f.run, f.workspace, new AbortController().signal, false), /Symlink/);
});
test("scaffold needs its explicit flag, runs with a minimal environment and reports failure", { skip: !sandboxBackend() }, async () => {
  const f = fixture(), script = join(f.directory, "seed.sh"), context = { scaffold_script: "seed.sh" };
  writeFileSync(script, 'test -z "$EVAL_SHOULD_NOT_LEAK" || exit 1\nprintf seed > seed.txt\n');
  await prepareEvalContext({ ...f.test, context }, f.run, f.workspace, new AbortController().signal, false);
  assert.equal(existsSync(join(f.workspace, "seed.txt")), false);
  await prepareEvalContext({ ...f.test, context }, f.run, f.workspace, new AbortController().signal, true);
  assert.equal(readFileSync(join(f.workspace, "seed.txt"), "utf8"), "seed");
  writeFileSync(script, "exit 7\n");
  await assert.rejects(prepareEvalContext({ ...f.test, context }, f.run, f.workspace, new AbortController().signal, true), /scaffold failed/);
});
test("actual eval can read added fixture directories but cannot write them even with a Write grant", async () => {
  const f = fixture(); mkdirSync(join(f.root, ".claude-plugin")); writeFileSync(join(f.root, ".claude-plugin/plugin.json"), '{"name":"fixture"}');
  mkdirSync(join(f.directory, "resources")); writeFileSync(join(f.directory, "resources/a.txt"), "original");
  let turns = 0, path = "";
  const provider = { id: "fixture", models: [], complete: async (request: CompletionRequest) => {
    turns++;
    if (turns === 1) { path = /Read-only fixture directories:\n([^\n]+)/.exec(request.system!)![1]! + "/a.txt"; return { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "read", name: "read_file", input: { path } }] }; }
    if (turns === 2) { assert.match(JSON.stringify(request.messages), /original/); return { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "write", name: "write_file", input: { path, content: "modified" } }] }; }
    assert.equal(readFileSync(path, "utf8"), "original"); return { text: "Done", stopReason: "end" as const, toolCalls: [] };
  } };
  const config = buildConfig({ cwd: f.root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  const result = await executePluginEval(f.root, { ...f.test, context: { add_dirs: ["resources"] }, execution: { allowed_tools: ["Read", "Write"], max_turns: 4 } }, "with", { config, provider }, new AbortController().signal, ["write_file"]);
  assert.equal(result.error, undefined); assert.equal(readFileSync(join(f.directory, "resources/a.txt"), "utf8"), "original");
});
