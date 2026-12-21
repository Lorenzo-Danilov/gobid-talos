import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PersistentKingdomChannel,
  resolveKingdomBus,
  kingdomIpcEnabled,
} from "../src/gobidgroup/kingdom-channel.js";
import { kingdomBus } from "../src/gobidgroup/kingdom-bus.js";

function tmpSession(): string {
  return mkdtempSync(join(tmpdir(), "talos-kchan-"));
}

test("kingdom-channel: cross-process via due istanze separate sullo stesso sessionDir", () => {
  const dir = tmpSession();
  try {
    const procA = new PersistentKingdomChannel(dir);
    const procB = new PersistentKingdomChannel(dir);

    procA.post("k1", "a", null, "scheletro pronto", 1);
    procA.post("k1", "a", "b", "ciao b", 2);

    const inB = procB.inbox("k1", "b");
    assert.deepEqual(inB.map((m) => m.text), ["scheletro pronto", "ciao b"]);
    assert.deepEqual(procB.inbox("k1", "b"), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kingdom-channel: il mittente non riceve i propri messaggi", () => {
  const dir = tmpSession();
  try {
    const ch = new PersistentKingdomChannel(dir);
    ch.post("k1", "a", null, "mio broadcast", 1);
    assert.deepEqual(ch.inbox("k1", "a"), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kingdom-channel: messaggio mirato NON visto dagli altri", () => {
  const dir = tmpSession();
  try {
    const ch = new PersistentKingdomChannel(dir);
    ch.post("k1", "a", "b", "solo per b", 1);
    assert.deepEqual(ch.inbox("k1", "c"), []);
    assert.deepEqual(ch.inbox("k1", "b").map((m) => m.text), ["solo per b"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kingdom-channel: cursori indipendenti per vassallo (persistiti su file)", () => {
  const dir = tmpSession();
  try {
    const ch = new PersistentKingdomChannel(dir);
    ch.post("k1", "a", null, "uno", 1);
    assert.equal(ch.inbox("k1", "b").length, 1);
    ch.post("k1", "a", null, "due", 2);
    assert.deepEqual(ch.inbox("k1", "b").map((m) => m.text), ["due"]);
    assert.deepEqual(ch.inbox("k1", "c").map((m) => m.text), ["uno", "due"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kingdom-channel: seq monotono cross-istanza (no collisioni)", () => {
  const dir = tmpSession();
  try {
    const a = new PersistentKingdomChannel(dir);
    const b = new PersistentKingdomChannel(dir);
    const m1 = a.post("k1", "a", null, "x", 1);
    const m2 = b.post("k1", "b", null, "y", 2);
    const m3 = a.post("k1", "a", null, "z", 3);
    assert.deepEqual([m1.seq, m2.seq, m3.seq], [1, 2, 3]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kingdom-channel: regni isolati e clear rimuove board+cursori", () => {
  const dir = tmpSession();
  try {
    const ch = new PersistentKingdomChannel(dir);
    ch.post("k1", "a", null, "x", 1);
    ch.post("k2", "a", null, "y", 2);
    ch.inbox("k1", "b");
    assert.equal(ch.history("k1").length, 1);
    assert.equal(ch.history("k2").length, 1);
    ch.clear("k1");
    assert.equal(ch.history("k1").length, 0);
    assert.equal(ch.history("k2").length, 1);
    assert.ok(!existsSync(join(dir, "k1.kingdom.bus.jsonl")));
    assert.ok(!existsSync(join(dir, "k1.kingdom.cursors.json")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kingdom-channel: potatura della board oltre il cap", () => {
  const dir = tmpSession();
  try {
    const ch = new PersistentKingdomChannel(dir, { maxBoard: 3 });
    for (let i = 1; i <= 5; i += 1) ch.post("k1", "a", null, `m${i}`, i);
    const hist = ch.history("k1");
    assert.equal(hist.length, 3);
    assert.deepEqual(hist.map((m) => m.text), ["m3", "m4", "m5"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kingdom-channel: facade sceglie il backend in base a env/sessionDir", () => {
  const dir = tmpSession();
  try {
    assert.equal(kingdomIpcEnabled({}), true);
    assert.equal(kingdomIpcEnabled({ TALOS_KINGDOM_IPC: "0" }), false);

    const fileBus = resolveKingdomBus({}, dir);
    assert.ok(fileBus instanceof PersistentKingdomChannel);

    const memBus = resolveKingdomBus({});
    assert.equal(memBus, kingdomBus);

    const forcedMem = resolveKingdomBus({ TALOS_KINGDOM_IPC: "off" }, dir);
    assert.equal(forcedMem, kingdomBus);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kingdom-channel: la potatura tiene i messaggi diretti non letti, entro un tetto", () => {
  const dir = tmpSession();
  try {
    const ch = new PersistentKingdomChannel(dir, { maxBoard: 3 });
    for (let i = 1; i <= 6; i += 1) ch.post("k1", "a", "b", `m${i}`, i);
    assert.equal(ch.history("k1").length, 6);
    assert.equal(ch.inbox("k1", "b").length, 6);
    ch.post("k1", "a", "b", "m7", 7);
    assert.deepEqual(ch.history("k1").map((m) => m.text), ["m5", "m6", "m7"]);
    assert.deepEqual(ch.inbox("k1", "b").map((m) => m.text), ["m7"]);
    for (let i = 1; i <= 50; i += 1) ch.post("k1", "a", "assente", `x${i}`, i);
    assert.equal(ch.history("k1").length, 30);
    ch.post("k1", "a", null, "per tutti", 1);
    assert.equal(ch.history("k1").at(-1)?.text, "per tutti");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
