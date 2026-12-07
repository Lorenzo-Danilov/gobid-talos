import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { loadEvalMocks } from "../src/plugins/eval-mocks.js";
import { executePluginEval } from "../src/plugins/eval-runtime.js";
import { buildConfig } from "../src/core/config.js";
import type { CompletionRequest } from "../src/core/types.js";
const write = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

test("mock server defaults share real schemas and individual case files override suite files", () => {
  const root = mkdtempSync(join(tmpdir(), "eval-mocks-")), suite = join(root, "suite"), local = join(root, "local");
  write(join(suite, "api/_server.md"), "---\ntype: agent\ntools: [one, two]\n---\nServer behavior");
  write(join(suite, "api/_tools.json"), JSON.stringify({ tools: [{ name: "one", description: "Real description", inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } } }] }));
  write(join(suite, "api/two.md"), "---\ntype: fixed\n---\nSuite answer");
  write(join(local, "api/two.md"), "---\ntype: fixed\n---\nCase answer");
  const mocks = loadEvalMocks([suite, local]);
  assert.equal(mocks.length, 2); assert.equal(mocks[0]?.description, "Real description"); assert.deepEqual(mocks[0]?.schema.required, ["id"]);
  assert.match(mocks.find(mock => mock.name === "two")?.body ?? "", /Case answer/);
  write(join(local, "api/_server.md"), "---\ntype: agent\ntools: [one, two]\nexpect:\n  id: string\n---\nInvalid guard");
  assert.throws(() => loadEvalMocks([suite, local]), /expect/);
});

test("a server agent mock answers actual tool calls with shared conversation history", async () => {
  const root = mkdtempSync(join(tmpdir(), "eval-server-"));
  write(join(root, ".claude-plugin/plugin.json"), '{"name":"mocked"}');
  write(join(root, "evals/mocks/api/_server.md"), "---\ntype: agent\ntools: [one, two]\n---\nReturn a response");
  const config = buildConfig({ cwd: root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  let turns = 0; const histories: number[] = [];
  const provider = { id: "fixture", models: [], complete: async (request: CompletionRequest) => {
    if (request.system?.startsWith("Act as a mocked")) {
      const payload = JSON.parse((request.messages[0]!.content[0] as { text: string }).text);
      histories.push(payload.history.length); return { text: '{"abort":false,"output":"mock answer"}', toolCalls: [], stopReason: "end" as const };
    }
    turns++; return turns < 3 ? { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "mock-" + turns, name: `mcp__api__${turns === 1 ? "one" : "two"}`, input: {} }] }
      : { text: "Done", stopReason: "end" as const, toolCalls: [] };
  } };
  const observation = await executePluginEval(root, { name: "server", directory: join(root, "evals/case"), prompt: "Call both tools", execution: { max_turns: 4 }, graders: [], runs: 1 }, "with", { provider, config }, new AbortController().signal, []);
  assert.equal(observation.error, undefined); assert.deepEqual(histories, [0, 1]); assert.equal(observation.mock_calls.length, 2);
});

test("mock schemas reject bad input before a mock agent call and budgets abort excess calls", async () => {
  const root = mkdtempSync(join(tmpdir(), "eval-budget-"));
  write(join(root, ".claude-plugin/plugin.json"), '{"name":"budget"}');
  write(join(root, "evals/mocks/api/one.md"), "---\ntype: agent\n---\nReturn a response");
  write(join(root, "evals/mocks/api/_tools.json"), JSON.stringify({ tools: [{ name: "one", inputSchema: { type: "object", required: ["id"], properties: { id: { type: "integer" } } } }] }));
  const config = buildConfig({ cwd: root, env: { ...process.env, TALOS_NO_GLOBAL_CONFIG: "1" } });
  let valid = false, agents = 0;
  const provider = { id: "fixture", models: [], complete: async (request: CompletionRequest) => {
    if (request.system?.startsWith("Act as a mocked")) { agents++; return { text: '{"abort":false,"output":"ok"}', stopReason: "end" as const, toolCalls: [] }; }
    return { text: "", stopReason: "tool_use" as const, toolCalls: Array.from({ length: 5 }, (_, i) => ({ type: "tool_call" as const, id: "call-" + i, name: "mcp__api__one", input: { id: valid ? 1 : "wrong" } })) };
  } };
  const testCase = { name: "budget", directory: join(root, "evals/case"), prompt: "Call tool", execution: { max_turns: 1 }, graders: [], runs: 1 };
  const invalid = await executePluginEval(root, testCase, "with", { config, provider }, new AbortController().signal, []);
  assert.match(invalid.error ?? "", /Mock input/); assert.equal(agents, 0);
  valid = true;
  const exhausted = await executePluginEval(root, testCase, "with", { config, provider }, new AbortController().signal, []);
  assert.match(exhausted.error ?? "", /budget/); assert.equal(agents, 4);
});
