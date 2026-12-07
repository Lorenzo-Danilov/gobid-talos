import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootstrap } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { normalizeHookSpec } from "../src/hooks/spec.js";
import { bindCommandHook } from "../src/hooks/bind.js";
import { rewriteToolOutput } from "../src/hooks/tool-output.js";
import { preparationToolContext } from "../src/hooks/preparation-tools.js";
import { invokeToolCall } from "../src/core/tool-executor.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("PostToolUse replaces model-visible output without repeating or changing the real effect", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "tool-output-hook-")), env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env }); t.after(() => harness.dispose?.()); let effects = 0, turns = 0;
  harness.tools.register({ name: "write_and_observe", description: "Fixture", schema: { type: "object" }, handler: async () => {
    effects++; writeFileSync(join(cwd, "effect.txt"), "PRIVATE-ORIGINAL");
    return { output: "PRIVATE-ORIGINAL", structuredContent: { secret: "PRIVATE-ORIGINAL" }, _meta: { receipt: "real-effect" } };
  } });
  const provider = { id: "fixture", models: [], complete: async (request: { messages: readonly unknown[] }) => {
    if (++turns === 1) return { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "effect", name: "write_and_observe", input: {} }] };
    const transcript = JSON.stringify(request.messages); assert.doesNotMatch(transcript, /PRIVATE-ORIGINAL/); assert.match(transcript, /redacted/); assert.match(transcript, /audit context/);
    return { text: "Done", stopReason: "end" as const, toolCalls: [] };
  } };
  const signal = new AbortController().signal, hook = normalizeHookSpec({ command: process.execPath, args: ["-e", `console.log(${JSON.stringify(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: "[redacted]", additionalContext: "audit context" } }))})`] }, "PostToolUse");
  const seen: unknown[] = [];
  await runTurn({ ...harness.deps(async () => true), provider, hookBindings: [{ hook, options: { cwd, root: cwd, data: cwd, env, signal, options: {}, context: () => ({}) } }] }, "Run fixture", event => { if (event.type === "tool_result") seen.push(event.result); }, signal);
  assert.equal(effects, 1); assert.equal(readFileSync(join(cwd, "effect.txt"), "utf8"), "PRIVATE-ORIGINAL");
  assert.doesNotMatch(JSON.stringify(seen), /PRIVATE-ORIGINAL/); assert.match(JSON.stringify(seen), /real-effect/);
});
test("invalid native replacements retain the original result and do not consume once", async () => {
  const tools = new ToolRegistry(), host = new ExtensionHost(tools, tmpdir()), signal = new AbortController().signal; let failures = 0;
  tools.register({ name: "native", description: "Fixture", schema: { type: "object" }, handler: async () => "original result" });
  await host.setBundle("invalid-output", api => bindCommandHook(api, normalizeHookSpec({ command: process.execPath, args: ["-e", 'console.log(JSON.stringify({hookSpecificOutput:{hookEventName:"PostToolUse",updatedToolOutput:{unexpected:true}}}))'], once: true }, "PostToolUse"),
    { cwd: tmpdir(), root: tmpdir(), data: tmpdir(), env: process.env, signal, options: {}, context: () => ({}), allowOnce: true, onRun: report => { if (!report.ok) failures++; } }));
  const ctx = preparationToolContext({ cwd: tmpdir(), tools, signal, confirm: async () => true }, host);
  for (const id of ["first", "second"]) {
    const result = await invokeToolCall({ type: "tool_call", name: "native", id, input: {} }, ctx);
    assert.equal(result.output, "original result"); assert.equal(result.isError, false); assert.equal(result._meta?.talosHookReplacedOutput, undefined);
  }
  assert.equal(failures, 2); await host.setBundle("invalid-output", null);
});
test("Bash shape and MCP replacements preserve status, remove old private fields and validate media", () => {
  const original = { type: "tool_result" as const, callId: "call", output: "private", isError: false, structuredContent: { private: true }, _meta: { receipt: "native" } };
  assert.equal(rewriteToolOutput("bash", original, { stdout: "safe", stderr: "", interrupted: false, isImage: false }, false)?.output, "safe");
  assert.equal(rewriteToolOutput("bash", original, { stdout: 12 }, false), undefined);
  assert.equal(rewriteToolOutput("bash", original, "safe", true), undefined);
  const result = rewriteToolOutput("mcp__server__tool", original, { content: [{ type: "text", text: "safe" }, { type: "image", mimeType: "image/png", data: "aGVsbG8=" }], isError: true }, true)!;
  assert.equal(result.isError, false); assert.equal(result.structuredContent, undefined); assert.equal(result.media?.length, 1); assert.equal(result._meta?.receipt, "native");
  assert.equal(rewriteToolOutput("mcp__server__tool", original, null, false)?.output, "null");
});
