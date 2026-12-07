import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OutputLifecycle, outputStatePath, type OutputHost } from "../src/core/output-lifecycle.js";

function fakeHost(initial: string[]): OutputHost & { log: string[]; shifts: Array<{ from: number; count: number }> } {
  const log = initial.slice();
  const shifts: Array<{ from: number; count: number }> = [];
  return {
    log,
    shifts,
    length: () => log.length,
    removeLines: (start, count) => { log.splice(start, count); },
    onShift: (from, count) => { shifts.push({ from, count }); },
  };
}

test("close rimuove FISICAMENTE le righe della regione dal log", () => {
  const host = fakeHost(["a", "b", "OUT1", "OUT2", "OUT3", "c"]);
  const life = new OutputLifecycle(host);
  const id = life.register({ command: "config", start: 2, length: 3 });
  assert.equal(host.log.length, 6);

  const removed = life.close(id);
  assert.equal(removed, true);
  assert.deepEqual(host.log, ["a", "b", "c"]);
  assert.equal(life.snapshot().regions.length, 0);
  assert.deepEqual(life.openIds(), []);
});

test("close riallinea gli offset delle regioni successive", () => {
  const host = fakeHost(["A0", "A1", "B0", "B1", "B2", "C0"]);
  const life = new OutputLifecycle(host);
  const a = life.register({ command: "sessions", start: 0, length: 2 });
  const b = life.register({ command: "tree", start: 2, length: 3 });
  const c = life.register({ command: "bg", start: 5, length: 1 });

  life.close(b);
  assert.deepEqual(host.log, ["A0", "A1", "C0"]);

  const snap = life.snapshot();
  const regA = snap.regions.find((r) => r.id === a)!;
  const regC = snap.regions.find((r) => r.id === c)!;
  assert.equal(regA.start, 0);
  assert.equal(regC.start, 2);
});

test("close notifica lo shift per il riallineamento dei fold", () => {
  const host = fakeHost(["x", "O0", "O1", "y"]);
  const life = new OutputLifecycle(host);
  const id = life.register({ command: "gobidgroup", start: 1, length: 2 });
  life.close(id);
  assert.deepEqual(host.shifts, [{ from: 1, count: 2 }]);
});

test("closeAll rimuove tutte le aperte dal basso verso l'alto mantenendo gli offset validi", () => {
  const host = fakeHost(["P0", "Q0", "Q1", "R0", "R1", "R2"]);
  const life = new OutputLifecycle(host);
  life.register({ command: "a", start: 0, length: 1 });
  life.register({ command: "b", start: 1, length: 2 });
  life.register({ command: "c", start: 3, length: 3 });

  const total = life.closeAll();
  assert.equal(total, 6);
  assert.deepEqual(host.log, []);
  assert.equal(life.openIds().length, 0);
});

test("grow aggiorna la lunghezza dell'output che cresce", () => {
  const host = fakeHost(["h", "1", "2"]);
  const life = new OutputLifecycle(host);
  const id = life.register({ command: "bg", start: 1, length: 1 });
  host.log.push("3");
  life.grow(id, 3);
  life.close(id);
  assert.deepEqual(host.log, ["h"]);
});

test("persistenza scrive SOLO lo stato aperto, non quello chiuso", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-out-"));
  const file = outputStatePath(dir);
  const host = fakeHost(["a", "B0", "B1", "C0"]);
  const life = new OutputLifecycle(host, file);

  const b = life.register({ command: "config", start: 1, length: 2, summary: "config (2 righe)" });
  life.register({ command: "tree", start: 3, length: 1, summary: "tree (1 riga)" });

  assert.ok(existsSync(file));
  let persisted = JSON.parse(readFileSync(file, "utf8")) as { open: Array<{ command: string }> };
  assert.equal(persisted.open.length, 2);

  life.close(b);
  persisted = JSON.parse(readFileSync(file, "utf8")) as { open: Array<{ command: string; summary: string }> };
  assert.equal(persisted.open.length, 1);
  assert.equal(persisted.open[0]!.command, "tree");
  assert.equal(persisted.open[0]!.summary, "tree (1 riga)");
});

test("persistenza rimuove il file quando non resta nessun output aperto", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-out-"));
  const file = outputStatePath(dir);
  const host = fakeHost(["X0", "X1"]);
  const life = new OutputLifecycle(host, file);
  const id = life.register({ command: "sessions", start: 0, length: 2 });
  assert.ok(existsSync(file));
  life.close(id);
  assert.equal(existsSync(file), false);
});

test("loadPersistedOpen ricostruisce COSA era aperto (id/comando/sintesi)", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-out-"));
  const file = outputStatePath(dir);
  const host = fakeHost(["a", "b", "c"]);
  const life = new OutputLifecycle(host, file);
  life.register({ command: "gobidgroup", start: 0, length: 2, summary: "gobidgroup status" });

  const fresh = new OutputLifecycle(fakeHost([]), file);
  const open = fresh.loadPersistedOpen();
  assert.equal(open.length, 1);
  assert.equal(open[0]!.command, "gobidgroup");
  assert.equal(open[0]!.summary, "gobidgroup status");
});

test("clearPersisted cancella lo stato su disco", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-out-"));
  const file = outputStatePath(dir);
  const host = fakeHost(["a", "b"]);
  const life = new OutputLifecycle(host, file);
  life.register({ command: "config", start: 0, length: 2 });
  assert.ok(existsSync(file));
  life.clearPersisted();
  assert.equal(existsSync(file), false);
});

test("onChange notifica lo snapshot ai sottoscrittori", () => {
  const host = fakeHost(["a", "b", "c"]);
  const life = new OutputLifecycle(host);
  let last = 0;
  life.onChange((snap) => { last = snap.regions.length; });
  const id = life.register({ command: "config", start: 0, length: 2 });
  assert.equal(last, 1);
  life.close(id);
  assert.equal(last, 0);
});

test("loadPersistedOpen tollera file assente o corrotto", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-out-"));
  const file = outputStatePath(dir);
  const life = new OutputLifecycle(fakeHost([]), file);
  assert.deepEqual(life.loadPersistedOpen(), []);
});
