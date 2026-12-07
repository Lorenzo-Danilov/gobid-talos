import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoomMemory } from "../src/gobidgroup/room-memory.js";
import {
  TestFailureMemory,
  InMemoryTestSink,
  failureId,
  formatTestFailureRecord,
  type TestFailureEvent,
} from "../src/gobidgroup/test-failure-memory.js";

function dir(): string {
  return mkdtempSync(join(tmpdir(), "tfm-"));
}

test("test-failure-memory: failureId stabile su (file,testName,command)", () => {
  const a = failureId("src/a.ts", "fa il login", "bun test");
  const b = failureId("src/a.ts", "fa il login", "bun test");
  const c = failureId("src/a.ts", "fa il logout", "bun test");
  assert.equal(a, b, "stessa coppia -> stesso id");
  assert.notEqual(a, c, "test diverso -> id diverso");
  assert.match(a, /^tf_[0-9a-f]{12}$/);
});

test("test-failure-memory: record apre un fallimento open e lo persiste", () => {
  const sink = new InMemoryTestSink();
  const mem = TestFailureMemory.open(dir(), "s1", sink);
  const rec = mem.record(
    {
      file: "src/auth.ts",
      testName: "verifica token",
      command: "bun test",
      error: "TypeError: jwt.verify is not a function",
      stack: "at verify (src/auth.ts:10)",
      suspectedCause: "import sbagliato del modulo jwt",
    },
    1000,
  );
  assert.equal(rec.status, "open");
  assert.equal(rec.file, "src/auth.ts");
  assert.equal(rec.openedAt, 1000);
  assert.equal(sink.ofType("test.failed").length, 1);
  assert.equal(mem.open().length, 1);
});

test("test-failure-memory: re-run dello stesso fallimento non duplica l'id", () => {
  const mem = TestFailureMemory.open(dir(), "s2", new InMemoryTestSink());
  const input = { file: "src/x.ts", testName: "t", command: "tsc -p .", error: "boom" };
  const r1 = mem.record(input, 1);
  const r2 = mem.record({ ...input, error: "boom 2" }, 2);
  assert.equal(r1.id, r2.id, "stesso id");
  assert.equal(mem.records().length, 1, "un solo fallimento distinto");
  assert.equal(mem.byId(r1.id)!.error, "boom 2", "l'errore corrente e' aggiornato");
});

test("test-failure-memory: transizione open -> fixed -> superseded", () => {
  const mem = TestFailureMemory.open(dir(), "s3", new InMemoryTestSink());
  const rec = mem.record({ file: "src/y.ts", testName: "calcola", error: "NaN" }, 10);
  const id = rec.id;

  const fixed = mem.markFixed(id, "gestito il caso input vuoto", 20);
  assert.equal(fixed!.status, "fixed");
  assert.equal(fixed!.fixedBy, "gestito il caso input vuoto");
  assert.equal(mem.open().length, 0);

  const sup = mem.markSuperseded(id, 30);
  assert.equal(sup!.status, "superseded");
  assert.equal(sup!.fixedBy, "gestito il caso input vuoto");
});

test("test-failure-memory: markFixed/markSuperseded su id sconosciuto -> undefined", () => {
  const mem = TestFailureMemory.open(dir(), "s4", new InMemoryTestSink());
  assert.equal(mem.markFixed("tf_inesistente", "x"), undefined);
  assert.equal(mem.markSuperseded("tf_inesistente"), undefined);
});

test("test-failure-memory: query per file/testName trova un fallimento gia' visto", () => {
  const mem = TestFailureMemory.open(dir(), "s5", new InMemoryTestSink());
  mem.record({ file: "src/pay.ts", testName: "iva 22%", error: "expected 22 got 0" }, 1);
  mem.record({ file: "src/pay.ts", testName: "sconto", error: "neg" }, 2);

  const all = mem.query("src/pay.ts");
  assert.equal(all.length, 2);
  const one = mem.query("src/pay.ts", "iva 22%");
  assert.equal(one.length, 1);
  assert.match(one[0]!.error, /expected 22/);
  assert.equal(mem.byFile("src/pay.ts").length, 2);
  assert.equal(mem.byTestName("sconto").length, 1);
});

test("test-failure-memory: persiste tra due open() sullo stesso store", () => {
  const d = dir();
  const m1 = TestFailureMemory.open(d, "persist", new InMemoryTestSink());
  const rec = m1.record({ file: "src/z.ts", testName: "t", error: "e" }, 1);
  m1.markFixed(rec.id, "patch", 2);

  const m2 = TestFailureMemory.open(d, "persist", new InMemoryTestSink());
  const cur = m2.byId(rec.id);
  assert.equal(cur!.status, "fixed");
  assert.equal(cur!.fixedBy, "patch");
  assert.equal(m2.allEvents().length, 2);
});

test("test-failure-memory: formatTestFailureRecord produce notazione Danilov", () => {
  const event: TestFailureEvent = {
    type: "test.failed",
    id: "tf_abc",
    file: "src/login.ts",
    testName: "rifiuta password vuota",
    command: "bun test",
    error: "AssertionError: expected reject",
    suspectedCause: "validazione mancante",
    status: "open",
    at: 1,
  };
  const rec = formatTestFailureRecord("testfail-R1", event);
  assert.match(rec.body, /INDICE/);
  assert.match(rec.body, /DEFINIZIONI/);
  assert.match(rec.body, /@fallimento\[tf_abc\]/);
  assert.match(rec.body, /test\.failed/);
  assert.match(rec.body, /OUTPUT:.*richiamabile via recall/);
  assert.ok(rec.terms.includes("login"));
  assert.ok(rec.terms.includes("test"));
});

test("test-failure-memory: eventi richiamabili via recall (RoomMemory.search)", () => {
  const d = dir();
  const mem = TestFailureMemory.open(d, "recall");
  const rec = mem.record(
    {
      file: "src/checkout.ts",
      testName: "applica coupon",
      command: "bun test",
      error: "coupon non applicato",
      suspectedCause: "ordine di applicazione sconto sbagliato",
    },
    1,
  );
  mem.markFixed(rec.id, "applicato coupon prima dell'IVA", 2);

  const rooms = RoomMemory.open(d, "recall");
  const hits = rooms.search("checkout coupon");
  assert.ok(hits.length >= 1, "il fallimento e' richiamabile");
  const bodies = hits.map((h) => h.record.body).join("\n");
  assert.match(bodies, /test\.(failed|fixed)/);
  assert.match(bodies, /coupon/);
});
