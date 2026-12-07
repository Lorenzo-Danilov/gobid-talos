import { test } from "node:test";
import assert from "node:assert/strict";
import { ReviewStore } from "../src/tui/review-store.js";
import type { AgentEvent } from "../src/core/types.js";

const call = (id: string, name = "bash", input: Record<string, unknown> = { command: id }): AgentEvent =>
  ({ type: "tool_call", call: { type: "tool_call", id, name, input } });
const result = (id: string, output: string, isError = false): AgentEvent =>
  ({ type: "tool_result", result: { type: "tool_result", callId: id, output, isError } });

test("review: associa risultati fuori ordine, conserva output e argomenti completi", () => {
  const store = new ReviewStore();
  store.begin("Verifica il progetto");
  store.record(call("a"), 100);
  store.record(call("b"), 110);
  const output = "riga\n".repeat(10_000) + "ULTIMA RIGA";
  store.record(result("b", output), 300);
  store.record(result("a", "errore completo\ncausa e stack", true), 400);
  assert.equal(store.entries()[0]?.state, "error");
  assert.equal(store.entries()[1]?.output, output);
  assert.equal(store.entries()[1]?.startedAt, 110);
  assert.equal(store.entries()[1]?.endedAt, 300);
  assert.deepEqual(store.entries()[1]?.input, { command: "b" });
});

test("review: call id uguali di agenti diversi e turni successivi restano distinti", () => {
  const store = new ReviewStore();
  store.begin("Primo turno");
  store.record(call("same"), 10);
  store.recordActor("frontend", call("same"));
  store.recordActor("frontend", result("same", "output frontend"));
  store.record(result("same", "output Talos"), 20);
  store.finish();
  store.begin("Secondo turno");
  store.record(call("same"), 30);
  store.record(result("same", "output nuovo"), 40);
  assert.deepEqual(store.entries().map(e => e.output), ["output Talos", "output frontend", "output nuovo"]);
});

test("review: registra cambiamenti riusciti e distingue tentativi falliti", () => {
  const store = new ReviewStore();
  store.record(call("edit", "edit_file", { path: "a.ts", old_string: "prima", new_string: "dopo" }));
  store.record(result("edit", "modificato: a.ts"));
  assert.deepEqual(store.entries()[0]?.change, { before: "prima", after: "dopo", scope: "fragment" });
  store.record(call("write", "write_file", { path: "b.ts", content: "nuovo" }));
  store.record(result("write", "scritto: b.ts"));
  store.change("write", { before: "precedente", after: "nuovo", scope: "file" });
  assert.equal(store.entries()[1]?.change?.before, "precedente");
  store.record(call("fail", "write_file", { path: "c.ts", content: "non scritto" }));
  store.record(result("fail", "permesso negato", true));
  assert.equal(store.entries()[2]?.change, undefined);
});

test("review: ripristino dalla cronologia senza inventare durate o esiti", () => {
  const store = new ReviewStore();
  store.reset([
    { role: "user", content: [{ type: "text", text: "Il mio obiettivo" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "1", name: "bash", input: { command: "test" } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "1", isError: false, output: "ok" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "2", name: "bash", input: { command: "interrotto" } }] },
  ]);
  assert.equal(store.goal, "Il mio obiettivo");
  assert.equal(store.entries()[0]?.state, "ok");
  assert.equal(store.entries()[0]?.startedAt, undefined);
  assert.equal(store.entries()[1]?.state, "stopped");
  store.reset();
  assert.equal(store.entries().length, 0);
  assert.equal(store.goal, "");
});

test("review: fine turno non trasforma operazioni senza risultato in successi", () => {
  const store = new ReviewStore();
  store.begin("Task");
  store.record(call("pending"));
  store.finish(true);
  assert.equal(store.entries()[0]?.state, "stopped");
  assert.equal(store.running, false);
  assert.equal(store.label, "Interrotto");
});

test("review: comunica la ritenzione e protegge le operazioni ancora attive", () => {
  const store = new ReviewStore(3);
  store.record(call("active"));
  for (let i = 0; i < 8; i++) { store.record(call(`c${i}`)); store.record(result(`c${i}`, "ok")); }
  assert.equal(store.entries().length, 3);
  assert.equal(store.entries()[0]?.target, "active");
  assert.equal(store.evicted, 6);
});

test("review: budget testo limita output grandi e conserva i tool attivi", () => {
  const store = new ReviewStore(2000, 1000);
  store.record(call("active"));
  store.record(call("large"));
  store.record(result("large", "x".repeat(2000)));
  assert.equal(store.evicted, 1);
  assert.deepEqual(store.entries().map(e => e.target), ["active"]);
  store.record(result("active", "ok"));
  for (let i = 0; i < 10; i++) {
    store.record(call(`small${i}`));
    store.record(result(`small${i}`, "y".repeat(200)));
  }
  assert.ok(store.entries().length < 10);
  assert.equal(store.entries().at(-1)?.output, "y".repeat(200));
  store.reset();
  store.record(call("fresh"));
  store.record(result("fresh", "ok"));
  assert.equal(store.evicted, 0);
  assert.equal(store.entries().length, 1);
});

test("review: eventi team includono file, errori, messaggi e consumi", () => {
  const store = new ReviewStore();
  store.record({ type: "kingdom", phase: "tool", slug: "qa", callId: "t", tool: "bash", state: "start", command: "bun test\nexit", at: 100 });
  store.record({ type: "kingdom", phase: "tool", slug: "qa", callId: "t", tool: "bash", state: "error", output: "test fallito", at: 200 });
  store.record({ type: "kingdom", phase: "file", slug: "ui", path: "app.ts", operation: "edit", edit: { oldString: "a", newString: "b" } });
  store.record({ type: "kingdom", phase: "usage", slug: "qa", inputTokens: 120, outputTokens: 10, totalTokens: 130, turns: 1, at: 210 });
  store.recordActor("qa", { type: "text", delta: "Verifica dettagliata." });
  store.recordActor("qa", { type: "done" });
  assert.equal(store.entries()[0]?.state, "error");
  assert.equal(store.entries()[0]?.input?.["command"], "bun test\nexit");
  assert.equal(store.entries()[1]?.change?.scope, "reported");
  assert.match(store.entries()[2]?.output ?? "", /Totale: 130/);
  assert.ok(store.entries().some(e => e.output === "Verifica dettagliata."));
});

test("review: un collaboratore staccato resta attivo dopo il turno principale", () => {
  const store = new ReviewStore();
  store.begin("Primo giro");
  store.record({ type: "kingdom", phase: "vassal", slug: "qa", state: "active" });
  store.record({ type: "kingdom", phase: "tool", slug: "qa", callId: "async", tool: "bash", state: "start", at: 100 });
  store.finish();
  assert.equal(store.running, true);
  assert.equal(store.label, "Collaboratori in esecuzione");
  store.begin("Secondo giro");
  store.record({ type: "kingdom", phase: "tool", slug: "qa", callId: "async", tool: "bash", state: "ok", output: "test passati", at: 200 });
  store.record({ type: "kingdom", phase: "end", reports: [{ slug: "qa", ok: true, rooms: 1, summary: "Verificato" }] });
  store.finish();
  assert.equal(store.entries().length, 2);
  assert.ok(store.entries().every(e => e.state === "ok"));
  assert.equal(store.running, false);
});
