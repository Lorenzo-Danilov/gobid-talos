import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "../src/core/types.js";
import { readTool } from "../src/tools/builtin.js";
import { clearWindowCheckpoints, endsMidCharacter } from "../src/tools/read-window-index.js";
import { compileSearchPattern, wholeTextPrefilter } from "../src/tools/regex-compat.js";

const text = (out: unknown) => typeof out === "string" ? out : JSON.stringify(out);

test("read_file windows resumed from checkpoints equal a scan from the start", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-readwin-"));
  try {
    const file = join(dir, "big.txt");
    const lines = Array.from({ length: 60_000 }, (_, i) => `riga ${i + 1} ${"è€𝄞".repeat(i % 13)}${i % 997 === 0 ? "\ufeff" : ""}${"x".repeat(i % 31)}`);
    writeFileSync(file, lines.join("\n"));
    assert.ok(statSync(file).size > 2_000_000);
    const ctx: ToolContext = { cwd: dir, signal: new AbortController().signal, confirm: async () => true };
    const windows = [[1, 5], [9_000, 7], [30_001, 40], [59_990, 50], [60_000, 1], [70_000, 5], [45_000, 0]] as const;
    const read = async (offset: number, limit: number) => text(await readTool.handler({ path: "big.txt", offset, ...(limit ? { limit } : {}) }, ctx));
    const cold = async (offset: number, limit: number) => { clearWindowCheckpoints(); const out = await read(offset, limit); clearWindowCheckpoints(); return out; };
    await read(59_999, 2);
    for (const [offset, limit] of windows) assert.equal(await read(offset, limit), await cold(offset, limit), `${offset}/${limit}`);
    await read(59_999, 2);
    const before = statSync(file);
    lines[100] = "cambiata";
    writeFileSync(file, lines.join("\n"));
    utimesSync(file, before.atime, before.mtime);
    for (const [offset, limit] of windows) assert.equal(await read(offset, limit), await cold(offset, limit), `dopo modifica ${offset}/${limit}`);
    assert.match(await read(101, 1), /^cambiata/);
  } finally {
    clearWindowCheckpoints();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("endsMidCharacter detects UTF-8 sequences split at the end of a chunk", () => {
  const euro = Buffer.from("€");
  assert.equal(endsMidCharacter(Buffer.from("abc")), false);
  assert.equal(endsMidCharacter(Buffer.concat([Buffer.from("a"), euro])), false);
  assert.equal(endsMidCharacter(Buffer.concat([Buffer.from("a"), euro.subarray(0, 2)])), true);
  assert.equal(endsMidCharacter(Buffer.concat([Buffer.from("a"), euro.subarray(0, 1)])), true);
  assert.equal(endsMidCharacter(Buffer.from("𝄞").subarray(0, 3)), true);
  assert.equal(endsMidCharacter(Buffer.from("𝄞")), false);
});

test("grep prefilter never rejects a text with a matching line", () => {
  const texts = [
    "alpha beta\nfoo\n  foo bar\nbaz", "foo", "\nfoo\n", "xfoo\nfoox", "a\r\nfoo\r\n", "è€ foo_bar\nFOO", "line\n\n\nend", "x".repeat(2500) + "foo\nfoo",
  ];
  const patterns = ["^foo$", "^foo", "foo$", "\\bfoo\\b", "\\Bfoo", "o\\B", "[^a]foo", "(?s)a.b", "^$", ".*", "FOO", "(?i)^foo", "foo(?!\\n)", "(?<=\\n)foo",
    "\\sfoo", "foo\\s*$", "^\\s+foo", "(foo)\\1?", "\\r$", "[\\s\\S]foo", "end$", "^line$", "€"];
  for (const pattern of patterns) {
    for (const ignoreCase of [false, true]) {
      const { regex } = compileSearchPattern(pattern, { ignoreCase });
      const prefilter = wholeTextPrefilter(regex);
      for (const body of texts) {
        const lineMatches = body.split("\n").some((line) => regex.test(line.length > 2000 ? line.slice(0, 2000) : line));
        if (lineMatches && prefilter) assert.equal(prefilter.test(body), true, `${pattern}/${ignoreCase}/${JSON.stringify(body.slice(0, 30))}`);
      }
    }
  }
  assert.equal(wholeTextPrefilter(/foo(?!x)/), null);
  assert.equal(wholeTextPrefilter(/(?<!x)foo/), null);
});
