import { test } from "node:test";
import assert from "node:assert/strict";
import { paginate, pageStore, isPaginated, pageOf, stripPageMarkers } from "../src/tools/pagination.js";
import { outputPageTool } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";

const textOf = (value: unknown): string => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");

const ctx: ToolContext = { cwd: process.cwd(), signal: new AbortController().signal, confirm: async () => true };

test("pagine da 8k ricostruiscono l'output integrale senza lacune o ripetizioni", () => {
  const original = Array.from({ length: 12000 }, (_, i) => `riga-${i}\n`).join("");
  const reconstructed = Array.from({ length: Math.ceil(original.length / 8000) }, (_, i) => {
    const page = pageOf(original, "test", i + 1, "tr1");
    assert.ok(page.length < 8300);
    return stripPageMarkers(page);
  }).join("");
  assert.equal(reconstructed, original);
});

test("paginate: testo corto resta invariato", () => {
  const s = "riga breve";
  assert.equal(paginate(s, "x"), s);
  assert.equal(isPaginated(paginate(s, "x")), false);
});

test("paginate: testo lungo -> pagina 1 + marker con id e output_page", () => {
  const big = "A".repeat(75_000);
  const out = paginate(big, "file test.txt");
  assert.match(out, /pagina 1\/10/);
  assert.match(out, /output_page id="pg\d+" page=2/);
  assert.equal(isPaginated(out), true);
  assert.ok(out.startsWith("A".repeat(8_000)));
  assert.ok(out.length < 8_300);
});

test("pageStore.page: recupera le pagine successive", () => {
  const big = "B".repeat(65_000);
  const out = paginate(big, "blob");
  const id = (/output_page id="(pg\d+)"/.exec(out) ?? [])[1] as string;
  assert.ok(id);
  const p2 = pageStore.page(id, 2);
  assert.match(p2 ?? "", /pagina 2\/9/);
  const p3 = pageStore.page(id, 9);
  assert.match(p3 ?? "", /pagina 9\/9/);
  assert.doesNotMatch(p3 ?? "", /prossima/);
});

test("output_page tool: ritorna la pagina richiesta o errore se id assente", async () => {
  const big = "C".repeat(40_000);
  const out = paginate(big, "blob");
  const id = (/output_page id="(pg\d+)"/.exec(out) ?? [])[1] as string;
  const res = await outputPageTool.handler({ id, page: 2 }, ctx);
  assert.match(res, /pagina 2\/5/);
  const miss = await outputPageTool.handler({ id: "pg99999", page: 2 }, ctx);
  assert.match(miss, /non disponibile/);
});

test("output_page: risolve anche gli id di ARCHIVIO (tr*), non solo le pagine in memoria", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { ToolOutputStore } = await import("../src/core/tool-result-store.js");

  const dir = mkdtempSync(join(tmpdir(), "talos-outpage-"));
  const store = ToolOutputStore.open(dir, "s-page");
  const body = `intestazione\n${"D".repeat(45_000)}`;
  const entry = store.put("call-1", "read_file", body);
  assert.ok(entry);

  const sessionCtx: ToolContext = { ...ctx, sessionDir: dir, sessionId: "s-page" };
  const first = await outputPageTool.handler({ id: entry!.id }, sessionCtx);
  assert.match(textOf(first), /pagina 1\/6/);
  assert.match(textOf(first), /read_file archiviato/);
  assert.ok(textOf(first).startsWith("intestazione"));
  const second = await outputPageTool.handler({ id: entry!.id, page: 2 }, sessionCtx);
  assert.match(textOf(second), /pagina 2\/6/);

  assert.match(textOf(await outputPageTool.handler({ id: "tr77" }, sessionCtx)), /non trovato/);
  assert.match(textOf(await outputPageTool.handler({ id: "tr1" }, ctx)), /archivio non disponibile/);
});
