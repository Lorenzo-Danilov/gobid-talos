import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../../src/core/session.js";
import type { Message } from "../../../src/core/types.js";

const msg = (role: "user" | "assistant", text: string): Message => ({ role, content: [{ type: "text", text }] });
const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "adv-sess-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

test("BUG: un append dopo una riga tipizzata troncata (scrittore morto a meta') perde il nodo al ricaricamento", t => {
  const root = dir(t);
  const s = Session.create(root, "a");
  s.append(msg("user", "uno"));
  appendFileSync(join(root, "a.jsonl"), '{"type":"usage","data":{"id":"u1","mod');
  s.append(msg("assistant", "due"));
  assert.equal(s.history().length, 2, "in memoria il nodo c'e'");
  assert.equal(Session.load(root, "a").history().length, 2, "il nodo appeso deve sopravvivere al ricaricamento");
});

test("BUG: un file con l'ultima riga nodo troncata (crash/power loss) rende l'intera sessione irrecuperabile", t => {
  const root = dir(t);
  const s = Session.create(root, "a");
  s.append(msg("user", "uno"));
  s.append(msg("assistant", "due"));
  const file = join(root, "a.jsonl");
  truncateSync(file, readFileSync(file).length - 15);
  let loaded: Session | undefined;
  try { loaded = Session.load(root, "a"); } catch { }
  assert.ok(loaded, "il prefisso valido della cronologia deve restare leggibile");
  assert.equal(loaded!.history().length, 1);
});

test("BUG: un BOM iniziale (file toccato da un editor Windows) invalida la prima riga e l'intera sessione", t => {
  const root = dir(t);
  const s = Session.create(root, "a");
  s.append(msg("user", "uno"));
  const file = join(root, "a.jsonl");
  writeFileSync(file, "\ufeff" + readFileSync(file, "utf8"));
  assert.equal(Session.load(root, "a").history().length, 1);
});

test("BUG: una riga 'null' (JSON valido) lancia TypeError invece dell'errore uniforme/skip delle altre righe non-nodo", t => {
  const root = dir(t);
  const s = Session.create(root, "a");
  s.append(msg("user", "uno"));
  appendFileSync(join(root, "a.jsonl"), "null\n42\n\"x\"\n");
  assert.equal(Session.load(root, "a").history().length, 1);
});
