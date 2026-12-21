import test from "node:test";
import assert from "node:assert/strict";
import { localExtension } from "./support/local-extension.js";
import type { ExtensionApi } from "../src/extensions/types.js";
import type { Tool, ToolContext } from "../src/core/types.js";
import { bashTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";

const load = localExtension("background-run"), options = { skip: !load };

async function setup() {
  const tools = new ToolRegistry();
  const extension = await load!();
  await extension({ registerTool: (tool: Tool) => tools.register(tool), log: () => {} } as unknown as ExtensionApi);
  const ctx: ToolContext = { cwd: process.cwd(), tools, signal: new AbortController().signal, confirm: async () => false };
  return { tools, ctx, alias: tools.get("bash_bg")! };
}

test("bash_bg: uses the registered bash implementation and respects removal/cancellation", options, async () => {
  const { tools, ctx, alias } = await setup();
  let calls = 0;
  tools.register({ ...bashTool, handler: async (input, received) => {
    calls++;
    assert.deepEqual(input, { command: "example", background: true });
    assert.strictEqual(received, ctx);
    return "host-specific result";
  } });
  assert.equal(await alias.handler({ command: "example" }, ctx), "host-specific result");
  const controller = new AbortController(); controller.abort();
  await alias.handler({ command: "example" }, { ...ctx, signal: controller.signal });
  assert.equal(calls, 1);
  tools.remove("bash");
  const missing = await alias.handler({ command: "example" }, ctx);
  assert.equal(typeof missing === "object" && missing.isError, true);
});

test("bash_bg: preserves the canonical permission action and shared-team git restriction", options, async () => {
  const { tools, ctx, alias } = await setup();
  tools.register(bashTool);
  const actions: string[] = [];
  const denied = { ...ctx, confirm: async (action: string) => { actions.push(action); return false; } };
  const refused = normalizeMcpToolResult(await alias.handler({ command: "echo example" }, denied));
  assert.equal(refused.isError, true);
  assert.match(textFromMcpToolResult(refused), /rifiutato/);
  assert.deepEqual(actions, ["bash"]);
  const blocked = await alias.handler({ command: "git reset --hard" }, {
    ...denied, kingdom: { id: "test", self: "worker", peers: [], isolated: false },
  });
  const blockedResult = normalizeMcpToolResult(blocked);
  assert.equal(blockedResult.isError, true);
  assert.match(textFromMcpToolResult(blockedResult), /BLOCCATO/);
  assert.deepEqual(actions, ["bash"], "team guard must reject before asking permission or starting a process");
});
