import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grepTolerantInput, grepTool } from "../src/tools/builtin.js";

test("grepTolerantInput: file_path come path e flag grep davanti al pattern", () => {
  assert.deepEqual(grepTolerantInput({ pattern: "foo", file_path: "src" }), { pattern: "foo", path: "src", ignoreCase: false, notes: [] });
  const flagged = grepTolerantInput({ pattern: "-rni TODO" });
  assert.equal(flagged.pattern, "TODO");
  assert.equal(flagged.ignoreCase, true);
  assert.equal(flagged.notes.length, 1);
  assert.equal(grepTolerantInput({ pattern: "-l foo", path: "a", file_path: "b" }).path, "a");
  assert.equal(grepTolerantInput({ pattern: "--force" }).pattern, "--force");
  assert.equal(grepTolerantInput({ pattern: "-x" }).pattern, "-x");
});

test("grep con file_path e flag trova davvero il testo", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "grep-tolerant-"));
  writeFileSync(join(cwd, "a.txt"), "riga uno\nTodo da fare\n");
  const ctx = { cwd, signal: new AbortController().signal, confirm: async () => true } as never;
  const out = String(await grepTool.handler({ pattern: "-ri todo", file_path: cwd }, ctx));
  assert.match(out, /a\.txt:2/);
});
