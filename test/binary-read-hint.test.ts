import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { binaryReadHint } from "../src/tools/binary-read-hint.js";
import { builtinTools } from "../src/tools/builtin.js";

test("binaryReadHint suggerisce il comando adatto al formato con il percorso quotato", () => {
  assert.match(binaryReadHint("/a/doc.PDF"), /pdftotext -layout '\/a\/doc\.PDF'/);
  assert.match(binaryReadHint("/a/x.zip"), /unzip -l '\/a\/x\.zip'/);
  assert.match(binaryReadHint("/a/it's.bin"), /file '\/a\/it'\\''s\.bin'/);
});

test("read_file su un binario piccolo lo rifiuta con il suggerimento invece di mostrare byte illeggibili", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "read-binary-"));
  writeFileSync(join(cwd, "archivio.zip"), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x41]));
  writeFileSync(join(cwd, "testo.txt"), "ciao\n");
  const read = builtinTools.find(tool => tool.name === "read_file")!;
  const ctx = { cwd, signal: new AbortController().signal, confirm: async () => true } as never;
  const out = await read.handler({ path: "archivio.zip" }, ctx) as { output?: string; isError?: boolean } | string;
  const text = typeof out === "string" ? out : out.output ?? "";
  assert.match(text, /binario/);
  assert.match(text, /unzip -l/);
  const ok = await read.handler({ path: "testo.txt" }, ctx);
  assert.match(typeof ok === "string" ? ok : (ok as { output: string }).output, /ciao/);
});
