import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createToolExecutor } from "../src/core/tool-executor.js";
import type { ToolContext } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { readTool } from "../src/tools/builtin.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function executor(cwd: string) {
  const tools = new ToolRegistry();
  tools.register(readTool);
  return createToolExecutor({ cwd, tools, signal: new AbortController().signal, confirm: async () => true } as ToolContext);
}

test("read_file su un'immagine la allega come input visivo invece di byte come testo", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-read-image-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "logo.png"), PNG);
  const result = await executor(cwd)({ type: "tool_call", id: "r1", name: "read_file", input: { path: "logo.png" } });
  assert.notEqual(result.isError, true);
  assert.match(result.output, /^immagine logo\.png \(image\/png, 1 KB\): allegata come input visivo$/);
  assert.equal(result.media?.length, 1);
  assert.equal(result.media![0]!.mime, "image/png");
  assert.equal(Buffer.from(result.media![0]!.data, "base64").equals(PNG), true);
  assert.doesNotMatch(result.output, /PNG|IHDR/, "nessun byte binario nel testo");
});

test("un'immagine oltre il tetto dei media da' un errore chiaro invece di sparire", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-read-image-big-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "foto.jpg"), Buffer.alloc(5 * 1024 * 1024 + 1, 1));
  const result = await executor(cwd)({ type: "tool_call", id: "r2", name: "read_file", input: { path: "foto.jpg" } });
  assert.equal(result.isError, true);
  assert.match(result.output, /immagine troppo grande \(5\.0 MB, massimo 5 MB\)/);
  assert.equal(result.media, undefined);
});
