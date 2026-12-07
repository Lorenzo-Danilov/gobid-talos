import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";

const message = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const texts = (session: Session): string[] => session.history().map((m) =>
  m.content.map((part) => part.type === "text" ? part.text : "").join(""));

test("session: una scrittura fallita non modifica testa, nome o compattazione", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-session-lifecycle-"));
  const dir = join(root, "journal");
  const retained = join(root, "retained");
  mkdirSync(dir);
  const session = Session.create(dir, "failure");
  session.append(message("primo"));
  const last = session.append(message("secondo"));
  session.setName("nome persistito");
  const before = session.history();
  renameSync(dir, retained);
  try {
    assert.throws(() => session.append(message("non scritto")));
    assert.equal(session.head, last.id);
    assert.deepEqual(session.history(), before);
    assert.throws(() => session.setName("non scritto"));
    assert.equal(session.name, "nome persistito");
    assert.throws(() => session.compact("non scritto", last.id, 50));
    assert.equal(session.lastCompaction, null);
    assert.deepEqual(session.history(), before);
  } finally {
    renameSync(retained, dir);
  }
  assert.deepEqual(Session.load(dir, session.id).history(), before);
  session.append(message("ripreso"));
  assert.deepEqual(texts(Session.load(dir, session.id)), ["primo", "secondo", "ripreso"]);
});

test("session: snapshot riusabile, invalidato da append, checkout e compact", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-session-cache-"));
  const session = Session.create(dir, "cache");
  const first = session.append(message("primo"));
  const kept = session.append(message("secondo"));
  const snapshot = session.history();
  assert.strictEqual(session.history(), snapshot);
  assert.ok(Object.isFrozen(snapshot));
  session.append(message("terzo"));
  assert.notStrictEqual(session.history(), snapshot);
  assert.equal(snapshot.length, 2);
  session.compact("riassunto", kept.id, 100);
  assert.deepEqual(texts(session), ["[Riepilogo del contesto precedente]\n\nriassunto", "secondo", "terzo"]);
  assert.ok(session.checkout(first.id));
  assert.deepEqual(texts(session), ["primo"]);
  session.append(message("ramo alternativo"));
  assert.deepEqual(texts(session), ["primo", "ramo alternativo"]);
  assert.deepEqual(texts(Session.load(dir, session.id)), texts(session));
  assert.ok(session.checkout(kept.id));
  assert.match(texts(session)[0]!, /riassunto/);
});
