import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { bashOutputTool, bashTool } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";

function context(): ToolContext {
  return {
    cwd: tmpdir(),
    signal: new AbortController().signal,
    confirm: async () => true,
  } as ToolContext;
}

test("bash espone controllo agentico per background e timeout", () => {
  const properties = bashTool.schema.properties as Record<string, unknown>;
  assert.ok(properties["background"]);
  assert.ok(properties["timeout_seconds"]);
  assert.match(bashTool.description, /bash_output/);
});

test("l'agente avvia, monitora e interrompe un proprio comando in background", async () => {
  const started = await bashTool.handler({
    command: 'node -e "setTimeout(() => {}, 30000)"',
    background: true,
  }, context());
  const id = /\[(shell\d+)\]/.exec(started)?.[1];
  assert.ok(id, started);
  try {
    const monitored = await bashOutputTool.handler({ id, wait: false }, context());
    assert.match(monitored, new RegExp(`^${id} \\[running\\]`));
  } finally {
    const stopped = await bashOutputTool.handler({ id, kill: true }, context());
    assert.equal(stopped, `terminato ${id}`);
  }
  const finalState = await bashOutputTool.handler({ id }, context());
  const result = normalizeMcpToolResult(finalState);
  assert.match(textFromMcpToolResult(result), /\[killed\]/);
  assert.equal(result.isError, true);
});
