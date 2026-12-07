import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderDiff, renderDiffParts } from "../src/tui/diff.js";
import { terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { writeTool, readTool, editTool } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";

const plain: TuiTheme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

function ctx(cwd: string): ToolContext {
  return { cwd, signal: new AbortController().signal, confirm: async () => true };
}

test("live diff paints only its viewport while preserving full counts and detail output", () => {
  const content = Array.from({ length: 2000 }, (_, i) => `line ${i} ` + "text ".repeat(20)).join("\n");
  let painted = 0;
  const theme = new Proxy({}, { get: (_, key) => (text: string) => {
    if (key === "diffAdded") painted++;
    return text;
  } }) as TuiTheme;
  const preview = renderDiffParts("", content, theme, { columns: 50, wrapLines: true, maxRows: 100 })!;
  assert.equal(painted, 100);
  assert.equal(preview.added, 2000);
  const full = renderDiffParts("", content, plain, { columns: 50, wrapLines: true })!;
  const rows = full.body.trimEnd().split("\n");
  assert.equal(preview.body, rows.slice(0, 100).join("\n") + "\n");
  assert.equal(preview.hiddenRows, rows.length - 100);
});

test("diff: file nuovo mostra tutte le righe come aggiunte", () => {
  const out = renderDiff("", "a\nb\nc", plain, { path: "x.txt" });
  assert.match(out, /\+3/);
  assert.match(out, /\+ a/);
  assert.match(out, /\+ c/);
});

test("diff: modifica mostra - e + sulla riga cambiata", () => {
  const out = renderDiff("uno\ndue\ntre", "uno\nDUE\ntre", plain, { context: 1 });
  assert.match(out, /- due/);
  assert.match(out, /\+ DUE/);
  assert.match(out, /  uno/);
});

test("diff: nessuna differenza -> stringa vuota", () => {
  assert.equal(renderDiff("uguale", "uguale", plain), "");
});

test("diff: collassa grandi blocchi invariati", () => {
  const big = Array.from({ length: 50 }, (_, i) => `riga${i}`).join("\n");
  const out = renderDiff(big, big + "\nNUOVA", plain, { context: 1 });
  assert.match(out, /righe invariate/);
  assert.match(out, /\+ NUOVA/);
});

test("diff: riscrittura estesa resta completa senza una matrice illimitata", () => {
  const before = Array.from({ length: 2000 }, (_, i) => `prima-${i}`).join("\n");
  const after = Array.from({ length: 2000 }, (_, i) => `dopo-${i}`).join("\n");
  const out = renderDiff(before, after, plain, { wrapLines: true });
  assert.match(out, /\+2000 −2000/);
  assert.match(out, /- prima-1999/);
  assert.match(out, /\+ dopo-1999/);
  const small = renderDiff(before, before.replace("prima-1000\n", "modificata\n"), plain);
  assert.match(small, /\+1 −1/);
  assert.match(small, /\+ modificata/);
});

test("diff: righe lunghe leggibili per intero, celle CJK e ANSI neutralizzato", () => {
  for (const width of [16, 32, 48, 80]) {
    const out = renderDiff("", "你好".repeat(30) + " FINE\x1b[2J", plain, { columns: width, wrapLines: true });
    assert.doesNotMatch(out, /\x1b\[2J/);
    assert.doesNotMatch(out.split("\n").slice(2).join("\n"), /…/);
    assert.equal((out.match(/你好/g) ?? []).length, 30);
    assert.match(out, /FINE/);
    for (const line of out.split("\n")) assert.ok(terminalWidth(line) <= width);
  }
});

test("write_file: path vuoto NON crea un file 'undefined', ritorna errore", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-wf-"));
  const res = await writeTool.handler({ content: "x" }, ctx(dir));
  assert.match(errorText(res), /path' mancante/);
  assert.equal(existsSync(join(dir, "undefined")), false);
});

test("write_file: content mancante ritorna errore (no scrittura vuota silenziosa)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-wf-"));
  const res = await writeTool.handler({ path: "a.txt" }, ctx(dir));
  assert.match(errorText(res), /content' mancante/);
  assert.equal(existsSync(join(dir, "a.txt")), false);
});

test("write_file: scrittura valida ok", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-wf-"));
  const res = await writeTool.handler({ path: "a.txt", content: "ciao" }, ctx(dir));
  assert.match(res, /^scritto: a\.txt/);
});

test("read_file/edit_file: path vuoto ritorna errore", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-rd-"));
  assert.match(errorText(await readTool.handler({}, ctx(dir))), /path' mancante/);
  assert.match(errorText(await editTool.handler({ old_string: "a", new_string: "b" }, ctx(dir))), /path' mancante/);
});
function errorText(value: unknown): string {
  const result = normalizeMcpToolResult(value);
  assert.equal(result.isError, true);
  return textFromMcpToolResult(result);
}
