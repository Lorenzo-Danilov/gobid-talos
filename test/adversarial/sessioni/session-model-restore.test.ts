import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastSessionModel } from "../../../src/core/session-model-restore.js";
import { saveSessionUsage } from "../../../src/core/session-usage.js";
import { Session } from "../../../src/core/session.js";

const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "adv-model-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
const rec = (d: string, file: string, id: string, model: string, at: number, extra: Record<string, unknown> = {}) =>
  saveSessionUsage(d, file, { id, sessionId: file, model, providerId: model.split("/")[0]!, at, ...extra } as never);

test("record senza actor ma con sessionId di worker: ignorato; con purpose mancante: conta", t => {
  const d = dir(t); const main = Session.create(d).id;
  rec(d, main, "u1", "a/m1", 1);
  rec(d, main, "u2", "b/worker", 5, { sessionId: `kw-${main}-x-1` });
  assert.equal(lastSessionModel(d, main), "a/m1");
});

test("purpose auxiliary/compaction mai decisivo, nemmeno se piu' recente", t => {
  const d = dir(t); const main = Session.create(d).id;
  rec(d, main, "u1", "a/m1", 1, { purpose: "context" });
  rec(d, main, "u2", "b/aux", 9, { purpose: "auxiliary" });
  rec(d, main, "u3", "c/comp", 10, { purpose: "compaction" });
  assert.equal(lastSessionModel(d, main), "a/m1");
});

test("timestamp uguali: vince l'ultimo scritto (deterministico)", t => {
  const d = dir(t); const main = Session.create(d).id;
  rec(d, main, "u1", "a/m1", 5); rec(d, main, "u2", "b/m2", 5); rec(d, main, "u3", "c/m3", 5);
  assert.equal(lastSessionModel(d, main), "c/m3");
});

test("modello solo-spazi o record fuori ordine", t => {
  const d = dir(t); const main = Session.create(d).id;
  rec(d, main, "u1", "a/m1", 5); rec(d, main, "u2", "   ", 9); rec(d, main, "u3", "b/old", 2);
  assert.equal(lastSessionModel(d, main), "a/m1");
});

test("BUG?: un file di sessione copiato/rinominato (altro id) perde il modello perche' i record portano il sessionId originale", t => {
  const d = dir(t); const original = Session.create(d, "originale").id;
  rec(d, original, "u1", "a/m1", 1, { purpose: "context" });
  copyFileSync(join(d, `${original}.jsonl`), join(d, "copia.jsonl"));
  assert.equal(lastSessionModel(d, "copia"), "a/m1");
});
