import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn, type AgentDeps } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import type { ExtensionApi, ModelRequestChange, ModelRequestView } from "../src/extensions/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";

async function send(t: TestContext, install: (api: ExtensionApi) => void) {
  const root = mkdtempSync(join(tmpdir(), "model-request-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_AUTO_TITLE: "0", ANTHROPIC_API_KEY: "chiave-finta" };
  const config = { ...buildConfig({ cwd: root, env }), sessionDir: join(root, "sessions"), model: "m", maxTokens: 500 }, session = Session.create(config.sessionDir), tools = new ToolRegistry();
  for (const name of ["uno", "due"]) tools.register({ name, description: name, schema: { type: "object" }, handler: async () => ({ output: "" }) } as unknown as Parameters<ToolRegistry["register"]>[0]);
  const host = new ExtensionHost(tools, root); await host.setBundle("prova", install);
  const requests: CompletionRequest[] = [];
  const provider: Provider = { id: "finto", models: ["m"], complete: async request => { requests.push(request); return { text: "fine", toolCalls: [], stopReason: "end_turn" } as unknown as ModelTurn; } };
  await runTurn({ config, provider, tools, session, host, env, confirm: async () => true } as unknown as AgentDeps, "ciao", () => {}, new AbortController().signal);
  assert.equal(requests.length, 1);
  return { request: requests[0]!, session };
}

test("an extension reads a copy of the request without keys or callbacks", async t => {
  const seen: ModelRequestView[] = [];
  const { request } = await send(t, api => api.on("model_request", event => { seen.push(event); (event as { system: string }).system = "cambiato"; (event.messages as unknown[]).length = 0; }));
  assert.deepEqual([seen.length, seen[0]!.provider, seen[0]!.model], [1, "finto", "m"]);
  assert.deepEqual(Object.keys(seen[0]!).sort(), ["effort", "maxTokens", "messages", "model", "provider", "sessionId", "system", "tools", "turnContext"]);
  assert.doesNotMatch(JSON.stringify(seen), /chiave-finta/);
  assert.notEqual(request.system, "cambiato"); assert.ok(request.messages.length > 0);
});

test("an extension changes text, tools and length, and the saved chat stays as written", async t => {
  const { request, session } = await send(t, api => api.on("model_request", event => ({ request: { system: event.system + " AGGIUNTA", maxTokens: 100, effort: "low",
    tools: event.tools!.filter(tool => tool.name === "uno").map(tool => ({ ...tool, description: "nuova" })), messages: [{ role: "user", content: [{ type: "text", text: "riscritto" }] }] } })));
  assert.match(request.system, / AGGIUNTA$/); assert.deepEqual([request.maxTokens, request.effort], [100, "low"]);
  assert.deepEqual(request.tools.map(tool => [tool.name, tool.description]), [["uno", "nuova"]]); assert.ok(request.tools[0]!.inputSchema);
  assert.match(JSON.stringify(request.messages), /riscritto/); assert.match(JSON.stringify(session.history()), /ciao/); assert.doesNotMatch(JSON.stringify(session.history()), /riscritto/);
});

test("it cannot change the model, add tools, raise the limit or break the messages", async t => {
  const change = { model: "altro", provider: "altro", signal: null, maxTokens: 9_999_999, messages: [{ role: "system", content: "x" }], tools: [{ name: "inventato", description: "x" }, { name: "due" }] } as unknown as ModelRequestChange;
  const { request } = await send(t, api => { api.on("model_request", () => ({ request: change })); api.on("model_request", () => { throw new Error("rotta"); }); });
  assert.deepEqual([request.model, request.maxTokens, request.tools.map(tool => tool.name)], ["m", 500, ["due"]]);
  assert.ok(request.signal instanceof AbortSignal); assert.match(JSON.stringify(request.messages), /ciao/);
});
