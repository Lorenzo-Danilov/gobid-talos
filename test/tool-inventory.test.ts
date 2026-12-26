import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { estimateToolDefinitionTokens } from "../src/core/compaction.js";
import type { ToolContext } from "../src/core/types.js";
import { lsTool, toolSearchTool } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { LEGACY_DISCOVERY_TOOL_NAMES } from "../src/tools/discovery.js";
import { pageStore } from "../src/tools/pagination.js";

function context(tools: ToolRegistry, signal = new AbortController().signal): ToolContext {
  return { cwd: process.cwd(), tools, signal, confirm: async () => true };
}

function catalog(size: number): ToolRegistry {
  const tools = new ToolRegistry();
  for (let i = 0; i < size; i++) tools.register({
    name: `feature_${String(i).padStart(3, "0")}`, description: "shared capability",
    schema: { type: "object", properties: { query: { type: "string" } } }, handler: async () => "ok",
  }, true);
  return tools;
}

test("discovery: one primary entry point preserves old calls, all-tools mode and exclusions", () => {
  for (const profile of [undefined, "chat"]) {
    const tools = createToolRegistry({ TALOS_HOST_PROFILE: profile, TALOS_TOOL_PROFILE: "standard" });
    assert.ok(tools.defs().some((tool) => tool.name === "tool_search"));
    for (const name of LEGACY_DISCOVERY_TOOL_NAMES) {
      assert.ok(tools.get(name), `${name} remains callable for saved sessions`);
      assert.ok(tools.isDeferred(name), `${name} does not occupy the initial prompt`);
    }
    const excluded = createToolRegistry({ TALOS_HOST_PROFILE: profile, TALOS_EXCLUDE_TOOLS: "tool_invoke" });
    assert.equal(excluded.get("tool_invoke"), undefined);
  }
  const all = createToolRegistry({ TALOS_DEFER_TOOLS: "0" });
  assert.deepEqual(all.names().filter(name => !all.defs().some(tool => tool.name === name)), ["apply_patch"]);
});

test("tool_search: complete paginated inventory without schema activation", async () => {
  const tools = catalog(205);
  const ctx = context(tools);
  const seen: string[] = [];
  let offset = 0;
  for (;;) {
    const page = JSON.parse(await toolSearchTool.handler({ offset }, ctx) as string);
    assert.ok(page.tools.length <= 40);
    seen.push(...page.tools);
    if (!page.truncated) break;
    offset = page.next_offset;
  }
  assert.equal(new Set(seen).size, 205);
  assert.equal(tools.defs().length, 0);
  const invalid = await toolSearchTool.handler({ offset: -1 }, ctx);
  assert.equal(typeof invalid === "object" && invalid.isError, true);
});

test("tool_search: bounded promotion, exact-name priority and compact misses on large catalogs", async () => {
  for (const limit of [1e9, Infinity, NaN, 2.9]) {
    const tools = catalog(500);
    const out = await toolSearchTool.handler({ query: "shared capability", limit }, context(tools));
    assert.equal(typeof out, "string");
    assert.ok(tools.defs().length <= 10);
  }
  const tools = catalog(500);
  await toolSearchTool.handler({ query: "feature_499", limit: 1 }, context(tools));
  assert.deepEqual(tools.activeNames(), ["feature_499"]);
  const miss = await toolSearchTool.handler({ query: "unobtainium" }, context(tools)) as string;
  assert.ok(miss.length < 600, "a miss must not dump 500 tool names");
  assert.ok(!miss.includes("feature_000"));
  await toolSearchTool.handler({ names: Array(100).fill("feature_001"), query: "shared" }, context(tools));
  assert.ok(tools.get("feature_001") && !tools.isDeferred("feature_001"));
  const abort = new AbortController(); abort.abort();
  const before = tools.defs();
  await toolSearchTool.handler({ names: ["feature_498"] }, context(tools, abort.signal));
  assert.strictEqual(tools.defs(), before, "aborted searches must not mutate the active tool set");
});

test("tool cost: SDK schema alias does not double the provider input budget", () => {
  const schema = { type: "object", properties: { payload: { type: "string", description: "x".repeat(4000) } } };
  const base = { name: "big_tool", description: "Example", inputSchema: schema };
  const tokens = estimateToolDefinitionTokens([base]);
  assert.equal(tokens, estimateToolDefinitionTokens([{ ...base, schema }]));
  assert.equal(tokens, estimateToolDefinitionTokens([{ name: base.name, description: base.description, schema }]));
});

test("list_dir: keeps directory markers and makes large results recoverable in pages", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-inventory-"));
  try {
    mkdirSync(join(dir, "folder"));
    writeFileSync(join(dir, "file.txt"), "");
    const ctx = { ...context(new ToolRegistry()), cwd: dir };
    assert.equal(await lsTool.handler({}, ctx), "file.txt\nfolder/");
    for (let i = 0; i < 300; i++) writeFileSync(join(dir, `${String(i).padStart(3, "0")}-${"x".repeat(130)}`), "");
    const out = await lsTool.handler({}, ctx) as string;
    assert.match(out, /output_page/);
    assert.ok(out.length < 31_000);
    const id = /id="(pg\d+)"/.exec(out)?.[1];
    assert.ok(id);
    assert.ok(pageStore.page(id, pageStore.totalPages(id))?.includes("file.txt\nfolder/"), "later entries remain recoverable");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
