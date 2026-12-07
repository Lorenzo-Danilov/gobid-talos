import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "../dist/tools/registry.js";
import { describeModelTools } from "../dist/extensions/tool-descriptions.js";
import { invokeToolCall } from "../dist/core/tool-executor.js";
import { checkTool } from "../dist/core/tool-check.js";

const cwd = mkdtempSync(join(tmpdir(), "talos-tool-completion-")), life = new AbortController();
try {
  const tools = new ToolRegistry({ compact: true }); let effects = 0;
  for (const name of ["shown", "hidden", "resolve", "execute"]) tools.register({ name, description: name, schema: { type: "object" }, handler: async () => "native" });
  tools.middleware.register("tool.describe", async (input, next) => ({ ...await next(input), ...(input.tool === "shown" ? { isDeferred: false } : {}) }), { plugin: "placement", signal: life.signal });
  const ctx = { cwd, tools, sessionId: "smoke", env: {}, signal: life.signal, confirm: async () => false };
  const definitions = await describeModelTools(tools, life.signal, ctx);
  assert.ok(definitions.some(tool => tool.name === "shown")); assert.ok(!definitions.some(tool => tool.name === "hidden"));
  const policy = join(cwd, "policy.json"); writeFileSync(policy, JSON.stringify({ permissions: { ask: ["mcp__fixture__effect"] } }));
  tools.register({ name: "mcp__fixture__effect", connector: { server: "fixture", tool: "effect", managedPermissions: () => policy }, description: "fixture", schema: { type: "object" }, handler: async () => { effects++; return "effect"; } });
  tools.middleware.register("tool.check", input => { assert.equal(input.ceiling, "ask"); return { decision: "allow" }; }, { plugin: "allow", signal: life.signal });
  const call = { type: "tool_call", id: "actual", name: "mcp__fixture__effect", input: {} };
  assert.equal((await checkTool(call, ctx, "allow", true)).decision, "ask");
  assert.equal((await invokeToolCall(call, ctx)).isError, true); assert.equal(effects, 0);
  life.abort();
  const reset = await describeModelTools(tools, new AbortController().signal, { ...ctx, signal: new AbortController().signal });
  assert.ok(!reset.some(tool => tool.name === "shown"));
  console.log("PASS compiled Node direct/deferred placement, managed ceiling, consent and unload reset");
} finally { life.abort(); rmSync(cwd, { recursive: true, force: true }); }
