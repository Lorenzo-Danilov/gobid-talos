import { test } from "node:test";
import assert from "node:assert/strict";
import { KingdomBus } from "../src/gobidgroup/kingdom-bus.js";

test("kingdom-bus: inbox consegna broadcast e messaggi mirati, non i propri", () => {
  const bus = new KingdomBus();
  bus.post("k1", "a", null, "scheletro pronto", 1);
  bus.post("k1", "a", "b", "ciao b", 2);
  bus.post("k1", "c", "a", "per a", 3);
  const inB = bus.inbox("k1", "b");
  assert.deepEqual(inB.map((m) => m.text), ["scheletro pronto", "ciao b"]);
  assert.deepEqual(bus.inbox("k1", "b"), []);
});

test("kingdom-bus: il mittente non riceve i propri messaggi", () => {
  const bus = new KingdomBus();
  bus.post("k1", "a", null, "mio broadcast", 1);
  assert.deepEqual(bus.inbox("k1", "a"), []);
});

test("kingdom-bus: nuovi messaggi dopo la prima lettura", () => {
  const bus = new KingdomBus();
  bus.post("k1", "a", null, "uno", 1);
  assert.equal(bus.inbox("k1", "b").length, 1);
  bus.post("k1", "a", null, "due", 2);
  const second = bus.inbox("k1", "b");
  assert.deepEqual(second.map((m) => m.text), ["due"]);
});

test("kingdom-bus: regni isolati e clear", () => {
  const bus = new KingdomBus();
  bus.post("k1", "a", null, "x", 1);
  bus.post("k2", "a", null, "y", 2);
  assert.equal(bus.inbox("k2", "b").length, 1);
  bus.clear("k1");
  assert.equal(bus.history("k1").length, 0);
  assert.equal(bus.history("k2").length, 1);
});
