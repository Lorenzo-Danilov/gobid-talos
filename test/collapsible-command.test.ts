import { test } from "node:test";
import assert from "node:assert/strict";
import { writeCollapsibleOutput, foldSummaryLine, type CollapsibleSink } from "../src/tui/collapsible-command.js";
import { CollapsibleRegistry } from "../src/core/collapsible-output.js";

class FakeSink implements CollapsibleSink {
  readonly log: string[] = [];
  readonly folds: { start: number; end: number; summary: string }[] = [];
  write(text: string): void {
    for (const l of text.replace(/\n+$/, "").split("\n")) this.log.push(l);
  }
  logLength(): number { return this.log.length; }
  fold(start: number, end: number, summary: string): number {
    this.folds.push({ start, end, summary });
    return this.folds.length;
  }
}

const longBody = Array.from({ length: 20 }, (_, i) => `riga ${i + 1}`).join("\n");

test("output lungo: registra nel registry e collassa in un fold", () => {
  const sink = new FakeSink();
  const reg = new CollapsibleRegistry();
  const id = writeCollapsibleOutput(sink, { summary: "  sommario", body: longBody, registry: reg, command: "config" });
  assert.ok(id, "ritorna un id del blocco collassabile");
  assert.equal(reg.size(), 1, "un blocco registrato");
  assert.equal(reg.get(id!)?.state, "closed", "nasce chiuso");
  assert.equal(sink.folds.length, 1, "il corpo e' collassato in un fold");
});

test("output corto: nessun collasso, scrittura inline", () => {
  const sink = new FakeSink();
  const reg = new CollapsibleRegistry();
  const id = writeCollapsibleOutput(sink, { summary: "  s", body: "una\ndue\ntre", registry: reg, collapseThreshold: 8 });
  assert.equal(id, null, "nessun blocco per output corto");
  assert.equal(reg.size(), 0, "niente registrato");
  assert.equal(sink.folds.length, 0, "nessun fold");
});

test("lifecycle: il blocco si apre, rende il corpo, e alla chiusura libera la memoria", () => {
  const sink = new FakeSink();
  const reg = new CollapsibleRegistry();
  const id = writeCollapsibleOutput(sink, { summary: "  s", body: longBody, registry: reg })!;
  assert.equal(reg.render(id), reg.get(id)!.summary, "chiuso: rende la summary");
  reg.open(id);
  assert.equal(reg.render(id), longBody, "aperto: rende il corpo completo");
  assert.ok(reg.get(id)!.materialized, "materializzato quando aperto");
  reg.close(id);
  assert.equal(reg.get(id)!.materialized, null, "cleanup: corpo rilasciato alla chiusura");
});

test("toggle alterna apri/chiudi", () => {
  const reg = new CollapsibleRegistry();
  const sink = new FakeSink();
  const id = writeCollapsibleOutput(sink, { summary: "  s", body: longBody, registry: reg })!;
  assert.equal(reg.toggle(id), "open");
  assert.equal(reg.toggle(id), "closed");
});

test("foldSummaryLine include il comando e il conteggio righe", () => {
  assert.match(foldSummaryLine(12, "config"), /\/config/);
  assert.match(foldSummaryLine(12, "config"), /12 righe/);
  assert.match(foldSummaryLine(5), /output/);
});
