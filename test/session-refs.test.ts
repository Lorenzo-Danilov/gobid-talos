import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SessionRefManager,
  refLabel,
  parseRefLabel,
} from "../src/core/session-refs.js";

test("register: assegna id progressivi img #1, img #2", () => {
  const mgr = new SessionRefManager();
  const a = mgr.register("/tmp/a.png");
  const b = mgr.register("/tmp/b.png");
  assert.equal(a.id, "img #1");
  assert.equal(a.index, 1);
  assert.equal(b.id, "img #2");
  assert.equal(b.index, 2);
  assert.equal(mgr.size, 2);
});

test("register: dedup dello stesso path riusa lo stesso id", () => {
  const mgr = new SessionRefManager();
  const first = mgr.register("/tmp/same.png");
  const again = mgr.register("/tmp/same.png");
  assert.equal(first.id, again.id);
  assert.equal(again.id, "img #1");
  assert.equal(mgr.size, 1);
});

test("register: kind diversi hanno contatori indipendenti", () => {
  const mgr = new SessionRefManager();
  assert.equal(mgr.register("/a.png", "img").id, "img #1");
  assert.equal(mgr.register("/b.pdf", "file").id, "file #1");
  assert.equal(mgr.register("/c.png", "img").id, "img #2");
  assert.equal(mgr.register("/d.pdf", "file").id, "file #2");
});

test("register: stesso path con kind diverso resta distinto", () => {
  const mgr = new SessionRefManager();
  const asImg = mgr.register("/shared.bin", "img");
  const asFile = mgr.register("/shared.bin", "file");
  assert.notEqual(asImg.id, asFile.id);
  assert.equal(mgr.size, 2);
});

test("resolve: ritorna il ref dato l'id, undefined se ignoto", () => {
  const mgr = new SessionRefManager();
  mgr.register("/tmp/a.png");
  const ref = mgr.resolve("img #1");
  assert.ok(ref);
  assert.equal(ref!.path, "/tmp/a.png");
  assert.equal(mgr.resolve("img #99"), undefined);
});

test("resolve: tollera spazi extra nell'etichetta", () => {
  const mgr = new SessionRefManager();
  mgr.register("/tmp/a.png");
  assert.equal(mgr.resolve("  img #1  ")!.path, "/tmp/a.png");
});

test("resolvePath: scorciatoia id -> path", () => {
  const mgr = new SessionRefManager();
  mgr.register("/tmp/x.webp");
  assert.equal(mgr.resolvePath("img #1"), "/tmp/x.webp");
  assert.equal(mgr.resolvePath("img #2"), undefined);
});

test("lookup / has: query per path e per id", () => {
  const mgr = new SessionRefManager();
  mgr.register("/tmp/a.png");
  assert.equal(mgr.lookup("/tmp/a.png")!.id, "img #1");
  assert.equal(mgr.lookup("/tmp/missing.png"), undefined);
  assert.ok(mgr.has("img #1"));
  assert.ok(!mgr.has("img #2"));
});

test("list: ordina per kind poi per indice", () => {
  const mgr = new SessionRefManager();
  mgr.register("/2.png", "img");
  mgr.register("/1.pdf", "file");
  mgr.register("/1.png", "img");
  const ids = mgr.list().map((r) => r.id);
  assert.deepEqual(ids, ["file #1", "img #1", "img #2"]);
});

test("expand: sostituisce le etichette note con i path, lascia le ignote", () => {
  const mgr = new SessionRefManager();
  mgr.register("/tmp/cat.png");
  mgr.register("/tmp/dog.png");
  const out = mgr.expand("confronta img #1 con img #2 e img #5");
  assert.equal(out, "confronta /tmp/cat.png con /tmp/dog.png e img #5");
});

test("reset: azzera mappa e contatori", () => {
  const mgr = new SessionRefManager();
  mgr.register("/tmp/a.png");
  mgr.register("/tmp/b.png");
  mgr.reset();
  assert.equal(mgr.size, 0);
  assert.equal(mgr.resolve("img #1"), undefined);
  assert.equal(mgr.register("/tmp/c.png").id, "img #1");
});

test("toJSON / fromJSON: round-trip e ripresa del contatore", () => {
  const mgr = new SessionRefManager();
  mgr.register("/a.png");
  mgr.register("/b.png");
  const snapshot = mgr.toJSON();

  const restored = SessionRefManager.fromJSON(snapshot);
  assert.equal(restored.size, 2);
  assert.equal(restored.resolvePath("img #2"), "/b.png");
  assert.equal(restored.register("/c.png").id, "img #3");
  assert.equal(restored.register("/a.png").id, "img #1");
});

test("refLabel / parseRefLabel: round-trip dell'etichetta", () => {
  assert.equal(refLabel("img", 3), "img #3");
  assert.deepEqual(parseRefLabel("img #3"), { kind: "img", index: 3 });
  assert.deepEqual(parseRefLabel("  file #12 "), { kind: "file", index: 12 });
  assert.equal(parseRefLabel("img #0"), null);
  assert.equal(parseRefLabel("not a ref"), null);
  assert.equal(parseRefLabel("#3"), null);
});
