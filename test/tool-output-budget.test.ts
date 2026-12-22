import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import { projectToolResult, boundHistoricalToolResults } from "../src/core/tool-artifacts.js";
import type { Message } from "../src/core/types.js";
import { toolCompressOptions } from "../src/core/tool-compress.js";

test("large web JSON and errors have bounded previews with complete recoverable originals", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-output-budget-"));
  try {
    const store = ToolOutputStore.open(dir, "session");
    const output = JSON.stringify({ results: Array.from({ length: 12 }, (_, n) => ({ n, content: "x".repeat(6000) })) });
    for (const isError of [false, true]) {
      const callId = String(isError);
      const result = projectToolResult({ type: "tool_result", callId, output, isError }, "smart_fetch_many", store, 1000, toolCompressOptions({}));
      assert.ok(result.output.length < 12300);
      assert.match(result.output, /output_page id="tr\d+"/);
      const entry = store.entry((result._meta?.talosArtifact as { id: string }).id);
      assert.equal(entry?.chars, output.length);
      assert.equal(store.text(entry!.id), output);
      assert.equal(result.isError, isError);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("read_file results bound themselves and are not cut to the generic preview", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-read-budget-"));
  try {
    const store = ToolOutputStore.open(dir, "session");
    const output = "riga\n".repeat(15_000);
    const result = projectToolResult({ type: "tool_result", callId: "r", output, isError: false }, "read_file", store, 1000, toolCompressOptions({}));
    assert.equal(result.output, output);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("without durable storage a long result stays intact", () => {
  const result = { type: "tool_result" as const, callId: "a", output: "a".repeat(20000), isError: false };
  assert.equal(projectToolResult(result, "read_file", null, 1000, toolCompressOptions({})), result);
});

test("resuming old history bounds large results once and preserves the saved original", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-history-budget-"));
  try {
    const store = ToolOutputStore.open(dir, "old-session");
    const output = "x".repeat(81741);
    const history: Message[] = [
      { role: "assistant", content: [{ type: "tool_call", id: "old", name: "smart_fetch_many", input: {} }] },
      { role: "tool", content: [{ type: "tool_result", callId: "old", output, isError: false }] },
    ];
    const projected = boundHistoricalToolResults(history, store, toolCompressOptions({}));
    assert.ok(JSON.stringify(projected).length < 12500);
    assert.equal(store.text(store.byCallId("old")!.id), output);
    assert.ok(JSON.stringify(history).includes(output));
    assert.deepEqual(boundHistoricalToolResults(projected, store, toolCompressOptions({})), projected);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("historical tool results are projected once per store and reused on later turns", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-history-reuse-"));
  try {
    const store = ToolOutputStore.open(dir, "reuse-session");
    const compression = toolCompressOptions({});
    const history: Message[] = [
      { role: "assistant", content: [{ type: "tool_call", id: "big", name: "smart_fetch_many", input: {} }] },
      { role: "tool", content: [{ type: "tool_result", callId: "big", output: "y".repeat(40000), isError: false }] },
    ];
    const first = boundHistoricalToolResults(history, store, compression);
    const calls = { put: 0, alias: 0 };
    const tracked = store as unknown as { put: (...args: unknown[]) => unknown; alias: (...args: unknown[]) => unknown };
    const put = tracked.put.bind(store), alias = tracked.alias.bind(store);
    tracked.put = (...args) => { calls.put += 1; return put(...args); };
    tracked.alias = (...args) => { calls.alias += 1; return alias(...args); };
    const second = boundHistoricalToolResults(history, store, compression);
    assert.deepEqual(calls, { put: 0, alias: 0 });
    assert.equal(second[1]!.content[0], first[1]!.content[0]);
    assert.deepEqual(second, first);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("historical projection keeps unchanged messages by identity", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-history-identity-"));
  try {
    const store = ToolOutputStore.open(dir, "identity-session");
    const history: Message[] = [
      { role: "user", content: [{ type: "text", text: "ciao" }] },
      { role: "assistant", content: [{ type: "tool_call", id: "small", name: "bash", input: {} }] },
      { role: "tool", content: [{ type: "tool_result", callId: "small", output: "ok", isError: false }] },
    ];
    const projected = boundHistoricalToolResults(history, store, toolCompressOptions({}));
    projected.forEach((message, index) => assert.equal(message, history[index]));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
