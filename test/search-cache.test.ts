import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../src/core/types.js";
import { globTool, grepTool } from "../src/tools/builtin.js";
import { clearSearchTextCache, searchTextCacheBytes } from "../src/tools/search-cache.js";
import { clearSourceCache } from "../src/tools/code-search.js";
import { CodeWikiCatalog, clearParsedCodeMaps } from "../src/gobidgroup/code-wiki-store.js";
import { emptyState } from "../src/gobidgroup/code-wiki-model.js";

function ctx(cwd: string, env: NodeJS.ProcessEnv = process.env): ToolContext {
  return { cwd, env, signal: new AbortController().signal, confirm: async () => true };
}

const text = (out: unknown) => typeof out === "string" ? out : String((out as { output?: unknown }).output ?? "");
const sorted = (out: string) => { const [head, ...rest] = out.split("\n"); return [head, ...rest.sort()].join("\n"); };

async function both(input: Record<string, unknown>, context: ToolContext): Promise<{ warm: string; cold: string }> {
  const warm = sorted(text(await grepTool.handler(input, context)));
  clearSearchTextCache();
  clearSourceCache();
  const cold = sorted(text(await grepTool.handler(input, context)));
  await grepTool.handler(input, context);
  return { warm, cold };
}

test("grep with warm caches equals a cold run across edits, additions, deletions and binary files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-grepcache-"));
  try {
    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    writeFileSync(join(dir, "src", "a.ts"), "const alpha = 1\nconst beta = 2\n");
    writeFileSync(join(dir, "src", "deep", "b.ts"), "alpha in deep\n");
    const context = ctx(dir);
    await grepTool.handler({ pattern: "alpha" }, context);
    const check = async (input: Record<string, unknown>) => {
      const { warm, cold } = await both(input, context);
      assert.equal(warm, cold, JSON.stringify(input));
      return warm;
    };
    await check({ pattern: "alpha" });
    const before = statSync(join(dir, "src", "a.ts"));
    writeFileSync(join(dir, "src", "a.ts"), "const gamma = 1\nconst alpha = 2\n");
    utimesSync(join(dir, "src", "a.ts"), before.atime, before.mtime);
    assert.match(await check({ pattern: "gamma" }), /a\.ts:1/);
    writeFileSync(join(dir, "src", "deep", "c.ts"), "alpha nuovo\n");
    assert.match(await check({ pattern: "alpha" }), /c\.ts/);
    unlinkSync(join(dir, "src", "deep", "b.ts"));
    assert.doesNotMatch(await check({ pattern: "alpha" }), /b\.ts/);
    writeFileSync(join(dir, "src", "bin.dat"), Buffer.from([0x61, 0x6c, 0x70, 0x68, 0x61, 0x00]));
    assert.doesNotMatch(await check({ pattern: "alpha" }), /bin\.dat/);
    writeFileSync(join(dir, "src", "bin.dat"), "alpha testo\n");
    assert.match(await check({ pattern: "alpha" }), /bin\.dat/);
    await check({ pattern: "ALPHA", ignore_case: true, glob: "*.ts" });
    const globWarm = text(await globTool.handler({ pattern: "**/*.ts" }, context));
    writeFileSync(join(dir, "src", "deep", "d.ts"), "");
    assert.match(text(await globTool.handler({ pattern: "**/*.ts" }, context)), /d\.ts/);
    assert.doesNotMatch(globWarm, /d\.ts/);
    assert.ok(searchTextCacheBytes() > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("grep secret masking follows each context even when the file text is cached", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-grepsecret-"));
  try {
    const token = "sk-ant-api03-" + "Q".repeat(40);
    writeFileSync(join(dir, "conf.ts"), `const key = "${token}"\n`);
    const masked = ctx(dir, { ...process.env, TALOS_SECRET_MASK: "1" });
    const plain = ctx(dir, { ...process.env, TALOS_SECRET_MASK: "0" });
    const first = text(await grepTool.handler({ pattern: "key" }, masked));
    assert.doesNotMatch(first, new RegExp(token));
    assert.match(text(await grepTool.handler({ pattern: "key" }, plain)), new RegExp(token));
    assert.equal(text(await grepTool.handler({ pattern: "key" }, masked)), first);
    clearSearchTextCache();
    assert.equal(text(await grepTool.handler({ pattern: "key" }, masked)), first);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("code map catalog returns the same state as a fresh parse after writes and external rewrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-mapcache-"));
  try {
    const catalog = new CodeWikiCatalog(dir);
    const fresh = (name: string) => { clearParsedCodeMaps(); const state = catalog.load(name); clearParsedCodeMaps(); return state; };
    catalog.update("m", () => ({ state: { ...emptyState("m", dir, 0), roots: [""] }, value: 1 }));
    assert.deepEqual(catalog.load("m"), fresh("m"));
    catalog.load("m");
    catalog.update("m", (current) => current && { state: { ...current, queries: [".: x"] }, value: 2 });
    assert.deepEqual(catalog.load("m")?.queries, [".: x"]);
    assert.deepEqual(catalog.list(), [fresh("m")]);
    const other = new CodeWikiCatalog(dir);
    other.update("m", (current) => current && { state: { ...current, queries: [".: y"] }, value: 3 });
    assert.deepEqual(catalog.load("m")?.queries, [".: y"]);
    assert.equal(catalog.remove("m"), true);
    assert.equal(catalog.load("m"), undefined);
  } finally {
    clearParsedCodeMaps();
    rmSync(dir, { recursive: true, force: true });
  }
});
