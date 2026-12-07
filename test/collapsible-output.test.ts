import { test } from "node:test";
import assert from "node:assert/strict";
import { CollapsibleRegistry } from "../src/core/collapsible-output.js";

test("collapsible: nasce chiuso e render mostra la sintesi", () => {
  const r = new CollapsibleRegistry();
  const id = r.register({ summary: "12 righe", content: "riga1\nriga2" });
  assert.equal(r.isOpen(id), false);
  assert.equal(r.render(id), "12 righe");
  assert.equal(r.size(), 1);
});

test("collapsible: open materializza il contenuto, render lo mostra", () => {
  const r = new CollapsibleRegistry();
  const id = r.register({ summary: "out", content: "contenuto completo" });
  assert.equal(r.open(id), true);
  assert.equal(r.isOpen(id), true);
  assert.equal(r.render(id), "contenuto completo");
  assert.equal(r.open(id), false);
});

test("collapsible: close rilascia il contenuto e invoca onCleanup una volta", () => {
  const r = new CollapsibleRegistry();
  let cleaned = 0;
  let cleanedId = "";
  const id = r.register({
    summary: "out",
    content: "pesante",
    open: true,
    onCleanup: (cid) => { cleaned += 1; cleanedId = cid; },
  });
  const it = r.get(id);
  assert.equal(it?.materialized, "pesante");
  assert.equal(r.close(id), true);
  assert.equal(r.get(id)?.materialized, null);
  assert.equal(cleaned, 1);
  assert.equal(cleanedId, id);
  assert.equal(r.close(id), false);
  assert.equal(cleaned, 1);
});

test("collapsible: toggle alterna stato e ritorna il nuovo stato", () => {
  const r = new CollapsibleRegistry();
  const id = r.register({ summary: "s", content: "c" });
  assert.equal(r.toggle(id), "open");
  assert.equal(r.toggle(id), "closed");
  assert.equal(r.toggle("inesistente"), null);
});

test("collapsible: contenuto lazy materializzato solo all'apertura", () => {
  const r = new CollapsibleRegistry();
  let calls = 0;
  const id = r.register({ summary: "s", content: () => { calls += 1; return "lazy"; } });
  assert.equal(calls, 0);
  assert.equal(r.open(id), true);
  assert.equal(r.render(id), "lazy");
  assert.equal(calls, 1);
  r.close(id);
  assert.equal(r.open(id), true);
  assert.equal(calls, 2);
});

test("collapsible: updateSummary cambia la riga compatta", () => {
  const r = new CollapsibleRegistry();
  const id = r.register({ summary: "0 righe", content: "x" });
  assert.equal(r.updateSummary(id, "5 righe"), true);
  assert.equal(r.render(id), "5 righe");
  assert.equal(r.updateSummary("nope", "y"), false);
});

test("collapsible: remove elimina e fa cleanup se aperto", () => {
  const r = new CollapsibleRegistry();
  let cleaned = 0;
  const id = r.register({ summary: "s", content: "c", open: true, onCleanup: () => { cleaned += 1; } });
  assert.equal(r.remove(id), true);
  assert.equal(cleaned, 1);
  assert.equal(r.get(id), undefined);
  assert.equal(r.size(), 0);
  assert.equal(r.remove(id), false);
});

test("collapsible: list rispetta l'ordine d'inserimento", () => {
  const r = new CollapsibleRegistry();
  const a = r.register({ summary: "a", content: "1" });
  const b = r.register({ summary: "b", content: "2" });
  const c = r.register({ summary: "c", content: "3" });
  assert.deepEqual(r.list().map((x) => x.id), [a, b, c]);
});

test("collapsible: closeAll chiude tutti gli aperti e conta solo le transizioni", () => {
  const r = new CollapsibleRegistry();
  r.register({ summary: "a", content: "1", open: true });
  r.register({ summary: "b", content: "2", open: true });
  r.register({ summary: "c", content: "3" });
  assert.equal(r.closeAll(), 2);
  assert.equal(r.list().every((x) => x.state === "closed"), true);
});

test("collapsible: onChange notifica sui cambi e unsubscribe ferma", () => {
  const r = new CollapsibleRegistry();
  let n = 0;
  const off = r.onChange(() => { n += 1; });
  const id = r.register({ summary: "s", content: "c" });
  r.open(id);
  r.close(id);
  assert.equal(n, 3);
  off();
  r.open(id);
  assert.equal(n, 3);
});
