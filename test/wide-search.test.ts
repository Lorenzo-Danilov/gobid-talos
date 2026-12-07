import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grepTool, wideSearchNote, WIDE_SEARCH_FILES } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";


function workspace(projects: number): string {
  const root = mkdtempSync(join(tmpdir(), "talos-monorepo-"));
  for (let p = 0; p < projects; p += 1) {
    const dir = join(root, `progetto-${p}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), '{"name":"p"}');
  }
  return root;
}

function ctx(cwd: string): ToolContext {
  return { cwd, signal: new AbortController().signal, confirm: async () => true };
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : String((value as { output?: string })?.output ?? "");
}

test("ricerca larga: dichiara il costo, i progetti e il rimedio", async () => {
  const root = workspace(4);
  const nota = await wideSearchNote(root, 28_575);
  assert.match(nota, /ricerca su 28575 file/);
  assert.match(nota, /contiene 4 progetti/);
  assert.match(nota, /progetto-0/);
  assert.match(nota, /path=<progetto>/, "il rimedio deve essere esplicito, non implicito");
});

test("ricerca economica o cartella singola: nessun avviso", async () => {
  const root = workspace(4);
  assert.equal(await wideSearchNote(root, WIDE_SEARCH_FILES - 1), "");
  assert.equal(await wideSearchNote(workspace(1), 50_000), "");
  assert.equal(await wideSearchNote(workspace(2), 50_000), "");
  const piatta = mkdtempSync(join(tmpdir(), "talos-flat-"));
  mkdirSync(join(piatta, "a")); mkdirSync(join(piatta, "b")); mkdirSync(join(piatta, "c"));
  assert.equal(await wideSearchNote(piatta, 50_000), "");
});

test("l elenco dei progetti resta compatto anche con un monorepo grande", async () => {
  const nota = await wideSearchNote(workspace(30), 40_000);
  assert.match(nota, /contiene 30 progetti/);
  assert.match(nota, /\+18\]?/, "oltre i primi 12 si conta, non si elenca");
  assert.ok(nota.length < 420, 'la nota non deve diventare essa stessa un muro di testo');
});

test("glob e grep appendono la nota, e restano silenziosi sul caso piccolo", async () => {
  const src = readFileSync(new URL("../src/tools/builtin.ts", import.meta.url), "utf8");
  const chiamate = src.match(/await wideSearchNote\(/g) || [];
  assert.ok(chiamate.length >= 2, "glob e grep devono entrambi appenderla");
  assert.match(src, /nessuna corrispondenza per: \$\{pattern\}\$\{tempo\}\$\{wide\}/);
  assert.match(src, /nessun file per: \$\{pattern\} \(da \$\{relForward\(ctx\.cwd, root\)\}\)\$\{wide\}/);

  const piccolo = mkdtempSync(join(tmpdir(), "talos-single-"));
  writeFileSync(join(piccolo, "a.ts"), "export const ago = 1;\n");
  const out = textOf(await grepTool.handler({ pattern: "ago" }, ctx(piccolo)));
  assert.match(out, /righe:/);
  assert.doesNotMatch(out, /ricerca su/);
});
