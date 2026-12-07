import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import { pageOf, stripPageMarkers } from "../src/tools/pagination.js";
import { DEFAULT_TOOL_INDEX, toolIndexPolicy } from "../src/core/tool-result-index.js";
import { outputPageTool, resetOutputPageCounters } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";


function ctx(sessionDir: string, sessionId: string): ToolContext {
  return {
    cwd: tmpdir(),
    signal: new AbortController().signal,
    confirm: async () => true,
    sessionId,
    sessionDir,
  };
}

function outputOf(value: unknown): string {
  if (typeof value === "string") return value;
  const raw = value as { output?: string };
  return String(raw?.output ?? "");
}

test("archivio: il recupero e' un ALIAS, non un archivio nuovo", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-store-"));
  const store = ToolOutputStore.open(dir, "s-alias");
  const first = store.put("call-1", "read_file", "contenuto lungo del file");
  assert.ok(first);
  assert.equal(first!.id, "tr1");

  const alias = store.alias("call-2", "tr1");
  assert.ok(alias, "l alias deve riuscire su un id esistente");
  assert.equal(alias!.id, "tr1", "nessun id nuovo: altrimenti nasce una nuova esca");
  assert.equal(store.byCallId("call-2")?.id, "tr1");

  const doppione = store.put("call-3", "output_page", "contenuto lungo del file");
  assert.equal(doppione?.id, "tr2", "il put normale crea sempre un id nuovo (ecco il ciclo)");

  assert.equal(store.alias("call-4", "tr99"), null);
});

test("paginazione: i marker in coda non si accumulano mai", () => {
  const sporco = "corpo del risultato"
    + "\n[read_file archiviato · pagina 1/1]"
    + "\n[output_page archiviato · pagina 1/1]"
    + "\n[output_page archiviato · pagina 1/1]";
  assert.equal(stripPageMarkers(sporco), "corpo del risultato");

  const reso = pageOf(sporco, "read_file archiviato", 1, "tr1");
  const marker = reso.match(/\[[^\]\n]*·\s*pagina[^\]]*\]/g) || [];
  assert.equal(marker.length, 1, "un solo marker, non una catena");
  assert.match(reso, /^corpo del risultato/);
  assert.match(reso, /completo, niente altro da recuperare/);
  assert.doesNotMatch(reso, /prossima: output_page/);

  const lungo = "x".repeat(70_000);
  const p1 = pageOf(lungo, "grep", 1, "pg9");
  assert.match(p1, /pagina 1\/9 · prossima: output_page id="pg9" page=2/);
  const ultima = pageOf(lungo, "grep", 9, "pg9");
  assert.match(ultima, /pagina 9\/9 · completo/);
});

test("output_page: il recupero identico ripetuto viene fermato, non ri-servito", async () => {
  resetOutputPageCounters();
  const dir = mkdtempSync(join(tmpdir(), "talos-store-"));
  const store = ToolOutputStore.open(dir, "s-loop");
  store.put("call-1", "read_file", "il contenuto archiviato");
  const c = { ...ctx(dir, "s-loop"), visibleOutputPages: new Set(["tr1:1"]) };

  const primo = outputOf(await outputPageTool.handler({ id: "tr1" }, c));
  assert.match(primo, /il contenuto archiviato/);
  const secondo = outputOf(await outputPageTool.handler({ id: "tr1" }, c));
  assert.match(secondo, /il contenuto archiviato/, "la seconda lettura resta legittima");

  const terzo = outputOf(await outputPageTool.handler({ id: "tr1" }, c));
  assert.doesNotMatch(terzo, /il contenuto archiviato/);
  assert.match(terzo, /gia' stato recuperato/);
  assert.match(terzo, /passa all'azione/);
  assert.match(terzo, /edit_file/);

  const compacted = { ...c, visibleOutputPages: new Set<string>() };
  assert.match(outputOf(await outputPageTool.handler({ id: "tr1" }, compacted)), /il contenuto archiviato/, "la pagina torna disponibile dopo la compattazione");

  ToolOutputStore.open(dir, "s-altra").put("call-9", "read_file", "il contenuto archiviato");
  const altra = outputOf(await outputPageTool.handler({ id: "tr1" }, ctx(dir, "s-altra")));
  assert.match(altra, /il contenuto archiviato/);
});

test("tool-index: le soglie seguono la finestra del modello, con pavimento sui default", () => {
  const nessuna = toolIndexPolicy({} as NodeJS.ProcessEnv);
  assert.equal(nessuna.triggerTokens, DEFAULT_TOOL_INDEX.triggerTokens, "senza finestra nota resta il default storico");
  assert.equal(nessuna.keepTokens, DEFAULT_TOOL_INDEX.keepTokens);

  const piccola = toolIndexPolicy({} as NodeJS.ProcessEnv, 128_000);
  assert.equal(piccola.triggerTokens, DEFAULT_TOOL_INDEX.triggerTokens);
  assert.equal(piccola.keepTokens, DEFAULT_TOOL_INDEX.keepTokens);

  const grande = toolIndexPolicy({} as NodeJS.ProcessEnv, 1_000_000);
  assert.equal(grande.triggerTokens, 120_000);
  assert.equal(grande.keepTokens, 60_000);
  assert.ok(grande.keepTokens > grande.triggerTokens * 0.4, "il tetto deve restare una frazione sensata della soglia");
  assert.ok(grande.keepTokens < grande.triggerTokens, "un tetto >= soglia renderebbe l intervento un no-op");

  const forzata = toolIndexPolicy({ TALOS_TOOL_INDEX_TRIGGER: "30000", TALOS_TOOL_INDEX_KEEP: "9000" } as unknown as NodeJS.ProcessEnv, 1_000_000);
  assert.equal(forzata.triggerTokens, 30_000);
  assert.equal(forzata.keepTokens, 9_000);
});
