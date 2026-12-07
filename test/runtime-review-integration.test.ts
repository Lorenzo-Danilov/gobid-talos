import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtinTools } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { ReviewStore } from "../src/tui/review-store.js";

test("review integration: failed edits and refused writes are not recorded as changes", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-runtime-review-"));
  try {
    const tools = new ToolRegistry();
    for (const tool of builtinTools) tools.register(tool);
    const review = new ReviewStore();
    review.begin("Review unsuccessful file operations");
    const execute = createToolExecutor({ cwd, tools, signal: new AbortController().signal,
      confirm: async () => false }, {
      onCall: call => review.record({ type: "tool_call", call }),
      onResult: (_call, result) => review.record({ type: "tool_result", result }),
    });
    for (const call of [
      { type: "tool_call" as const, id: "missing", name: "edit_file",
        input: { path: "missing.txt", old_string: "before", new_string: "after" } },
      { type: "tool_call" as const, id: "denied", name: "write_file",
        input: { path: "denied.txt", content: "not approved" } },
    ]) {
      const result = await execute(call);
      assert.equal(result.isError, true, result.output);
    }
    review.finish();
    const entries = review.entries();
    assert.equal(entries.length, 2);
    assert.ok(entries.every(entry => entry.state === "error"));
    assert.ok(entries.every(entry => entry.change === undefined));
    assert.ok(entries.every(entry => !!entry.output));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
