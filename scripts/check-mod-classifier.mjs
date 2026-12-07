import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "../dist/tools/registry.js";
import { ProviderRegistry } from "../dist/providers/registry.js";
import { registerModServices } from "../dist/tools/mod-services.js";
import { buildConfig } from "../dist/core/config.js";
import { invokeToolCall } from "../dist/core/tool-executor.js";

const cwd = mkdtempSync(join(tmpdir(), "talos-classifier-smoke-"));
try {
  const tools = new ToolRegistry(), providers = new ProviderRegistry(), requests = [];
  providers.register({ id: "fixture", models: ["claude-opus-5", "claude-haiku-4"], complete: async request => {
    requests.push(request); return { text: "bug", toolCalls: [], stopReason: "end" };
  } });
  const config = buildConfig({ cwd, env: { HOME: cwd, TALOS_NO_GLOBAL_CONFIG: "1" }, model: "fixture/claude-opus-5" });
  registerModServices(tools, () => providers, () => config);
  const ctx = { cwd, tools, env: {}, sessionId: "smoke", sessionDir: config.sessionDir,
    signal: new AbortController().signal, confirm: async () => true };
  const call = { type: "tool_call", id: "smoke", name: "model_classify", input: { text: "Issue", labels: ["bug", "feature"] } };
  const classified = await invokeToolCall(call, ctx);
  assert.equal(classified.isError, false, classified.output);
  assert.deepEqual(JSON.parse(classified.output), { label: "bug" });
  assert.equal(requests[0].model, "claude-haiku-4");
  assert.equal((await invokeToolCall(call, { ...ctx, confirm: async () => false })).isError, true);
  assert.equal(requests.length, 1);
  const alias = await invokeToolCall({ ...call, name: "model_complete", input: { model: "haiku", prompt: "Standalone" } }, ctx);
  assert.equal(alias.isError, false, alias.output);
  assert.equal(JSON.parse(alias.output).model, "fixture/claude-haiku-4");
  console.log("PASS compiled Node classifier selection, consent and auxiliary model aliases");
} finally { rmSync(cwd, { recursive: true, force: true }); }
