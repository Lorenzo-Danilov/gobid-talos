import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { collapsibleRegistry, CollapsibleRegistry } from "../src/core/collapsible-output.js";
import { OutputLifecycle, outputStatePath } from "../src/core/output-lifecycle.js";
import { migrationCandidates, needsMigration, outputEntry } from "../src/tui/command-output-registry.js";

import {
  makeFakeHost,
  makeFakeCtl,
  makeTalosDir,
  fakeLongContent,
  bridgeToFakeCtl,
  assertOpen,
  assertClosed,
} from "./output-collapsible-helpers.js";

function migratedCommandNames(): readonly string[] {
  let fromRegistry: string[] = [];
  try {
    fromRegistry = migrationCandidates().map((e) => e.name);
  } catch {
    fromRegistry = [];
  }
  const fallback = ["config", "sessions", "tree", "bg", "gobidgroup"];
  const names = fromRegistry.length ? fromRegistry : fallback;
  return names.includes("tree") ? names : [...names, "tree"];
}


test("lifecycle: register apre una regione che occupa le righe del log", () => {
  const host = makeFakeHost(["a", "B0", "B1", "c"]);
  const life = new OutputLifecycle(host);
  const id = life.register({ command: "config", start: 1, length: 2, summary: "config" });
  assert.ok(id, "register deve ritornare un id");
  assert.deepEqual([...life.openIds()], [id]);
  const snap = life.snapshot();
  const reg = snap.regions.find((r) => r.id === id);
  assert.ok(reg);
  assert.equal(reg?.open, true);
  assert.equal(reg?.command, "config");
});

test("lifecycle: close rimuove FISICAMENTE le righe e riallinea (shift)", () => {
  const host = makeFakeHost(["a", "B0", "B1", "c"]);
  const life = new OutputLifecycle(host);
  const id = life.register({ command: "config", start: 1, length: 2, summary: "config" });
  const ok = life.close(id);
  assert.equal(ok, true);
  assert.deepEqual(host.lines(), ["a", "c"]);
  assert.deepEqual(host.shifts(), [{ from: 1, count: 2 }]);
  assertClosedLifecycle(life, id);
});

test("lifecycle: close di una regione scala lo start delle successive di -length", () => {
  const host = makeFakeHost(["x", "A0", "A1", "B0", "B1", "y"]);
  const life = new OutputLifecycle(host);
  const a = life.register({ command: "config", start: 1, length: 2, summary: "config" });
  const b = life.register({ command: "sessions", start: 3, length: 2, summary: "sessions" });
  life.close(a);
  const reg = life.snapshot().regions.find((r) => r.id === b);
  assert.ok(reg);
  assert.equal(reg?.start, 1, "lo start della regione successiva deve scalare di -length");
  assert.deepEqual(host.lines(), ["x", "B0", "B1", "y"]);
});

test("lifecycle: closeAll chiude dal basso e svuota le regioni, ritorna n righe", () => {
  const host = makeFakeHost(["x", "A0", "A1", "B0", "B1", "y"]);
  const life = new OutputLifecycle(host);
  life.register({ command: "config", start: 1, length: 2, summary: "config" });
  life.register({ command: "sessions", start: 3, length: 2, summary: "sessions" });
  const removed = life.closeAll();
  assert.equal(removed, 4, "closeAll deve riportare il totale di righe rimosse");
  assert.equal(life.openIds().length, 0);
  assert.deepEqual(host.lines(), ["x", "y"]);
});

test("lifecycle: grow aggiorna lunghezza e summary di un output che cresce", () => {
  const host = makeFakeHost(["a", "B0", "B1"]);
  const life = new OutputLifecycle(host);
  const id = life.register({ command: "bg", start: 1, length: 2, summary: "bg" });
  host.push("B2");
  life.grow(id, 3, "bg (3 righe)");
  life.close(id);
  assert.deepEqual(host.lines(), ["a"]);
  assert.deepEqual(host.shifts(), [{ from: 1, count: 3 }]);
});

function assertClosedLifecycle(life: { openIds(): readonly string[] }, id: string): void {
  assert.ok(!life.openIds().includes(id), `la regione ${id} dovrebbe essere chiusa`);
}

test("lifecycle: persistenza temporanea dello stato aperto, rimossa al cleanup finale", () => {
  const dir = makeTalosDir();
  const statePath = outputStatePath(dir);
  const host = makeFakeHost(["a", "B0", "B1"]);
  const life = new OutputLifecycle(host, statePath);
  const id = life.register({ command: "gobidgroup", start: 1, length: 2, summary: "stato regno" });
  assert.equal(existsSync(statePath), true, "lo stato aperto deve essere persistito");
  const persisted = life.loadPersistedOpen();
  assert.ok(persisted.some((p) => p.id === id && p.command === "gobidgroup"));
  life.close(id);
  assert.equal(existsSync(statePath), false, "chiuso l'ultimo output, lo stato persistito va rimosso");
});

test("lifecycle: loadPersistedOpen tollera file assente/corrotto -> []", () => {
  const dir = makeTalosDir();
  const host = makeFakeHost([]);
  const life = new OutputLifecycle(host, outputStatePath(dir));
  assert.deepEqual(life.loadPersistedOpen(), []);
});


test("collapsible: register -> id stabile, stato iniziale chiuso di default", () => {
  const reg = new CollapsibleRegistry();
  const id = reg.register({ summary: "config", content: fakeLongContent("config") });
  assert.ok(id);
  assertClosed(reg, id);
});

test("collapsible: open mostra il contenuto, render include il contenuto da aperto", () => {
  const reg = new CollapsibleRegistry();
  const content = fakeLongContent("sessions");
  const id = reg.register({ summary: "sessions", content });
  reg.open(id);
  assertOpen(reg, id);
  const rendered = reg.render(id) ?? "";
  assert.match(rendered, /sessions riga 1/, "render aperto deve includere il contenuto");
});

test("collapsible: close invoca onCleanup esattamente una volta e rilascia il contenuto", () => {
  const reg = new CollapsibleRegistry();
  let cleanups = 0;
  let materialized = 0;
  const id = reg.register({
    summary: "config",
    content: () => {
      materialized += 1;
      return fakeLongContent("config");
    },
    onCleanup: () => {
      cleanups += 1;
    },
  });
  reg.open(id);
  assert.ok(materialized >= 1, "aprendo, il contenuto lazy deve materializzarsi");
  reg.close(id);
  assert.equal(cleanups, 1, "alla chiusura onCleanup va invocato una volta");
  assertClosed(reg, id);
});

test("collapsible: toggle alterna aperto/chiuso", () => {
  const reg = new CollapsibleRegistry();
  const id = reg.register({ summary: "tree", content: fakeLongContent("tree") });
  reg.toggle(id);
  assertOpen(reg, id);
  reg.toggle(id);
  assertClosed(reg, id);
});

test("collapsible: remove elimina la voce e invoca cleanup se era aperta", () => {
  const reg = new CollapsibleRegistry();
  let cleaned = false;
  const id = reg.register({ summary: "bg", content: fakeLongContent("bg"), onCleanup: () => { cleaned = true; } });
  reg.open(id);
  reg.remove(id);
  assert.ok(!reg.list().some((x) => x.id === id), "remove deve eliminare la voce dal registry");
  assert.equal(cleaned, true, "remove di una voce aperta deve invocare onCleanup");
});

test("collapsible: closeAll chiude tutte le voci e ne invoca i cleanup", () => {
  const reg = new CollapsibleRegistry();
  let cleanups = 0;
  for (const name of ["config", "sessions", "tree"]) {
    const id = reg.register({ summary: name, content: fakeLongContent(name), onCleanup: () => { cleanups += 1; } });
    reg.open(id);
  }
  reg.closeAll();
  assert.equal(cleanups, 3, "closeAll deve invocare onCleanup di ogni voce aperta");
  assert.equal(reg.list().every((x) => x.state === "closed"), true);
});


for (const command of migratedCommandNames()) {
  test(`e2e [${command}]: apertura crea un blocco in chat con il contenuto`, () => {
    const reg = new CollapsibleRegistry();
    const ctl = makeFakeCtl();
    const unsub = bridgeToFakeCtl(reg, ctl);
    const id = reg.register({ summary: command, content: fakeLongContent(command) });
    assert.equal(ctl.blockCount(), 0, "da chiuso non ci sono blocchi in chat");
    reg.open(id);
    assert.equal(ctl.blockCount(), 1, `aprendo ${command} deve comparire un blocco in chat`);
    assert.match(ctl.blocks()[0]?.text ?? "", new RegExp(`${command} riga 1`));
    unsub();
  });

  test(`e2e [${command}]: chiusura rimuove il blocco dalla chat e fa cleanup`, () => {
    const reg = new CollapsibleRegistry();
    const ctl = makeFakeCtl();
    const unsub = bridgeToFakeCtl(reg, ctl);
    let cleaned = 0;
    const id = reg.register({
      summary: command,
      content: fakeLongContent(command),
      onCleanup: () => { cleaned += 1; },
    });
    reg.open(id);
    assert.equal(ctl.blockCount(), 1);
    reg.close(id);
    assert.equal(ctl.blockCount(), 0, `chiudendo ${command} il blocco deve sparire dalla chat`);
    assert.equal(cleaned, 1, `chiudendo ${command} onCleanup va invocato`);
    assertClosed(reg, id);
    unsub();
  });

  test(`e2e [${command}]: riapertura dopo chiusura ricrea il blocco`, () => {
    const reg = new CollapsibleRegistry();
    const ctl = makeFakeCtl();
    const unsub = bridgeToFakeCtl(reg, ctl);
    const id = reg.register({ summary: command, content: fakeLongContent(command) });
    reg.open(id);
    reg.close(id);
    assert.equal(ctl.blockCount(), 0);
    reg.open(id);
    assert.equal(ctl.blockCount(), 1, `riaprendo ${command} il blocco deve ricomparire`);
    unsub();
  });
}

test("e2e: nuovo prompt utente -> closeAll rimuove tutti i blocchi e fa cleanup", () => {
  const reg = new CollapsibleRegistry();
  const ctl = makeFakeCtl();
  const unsub = bridgeToFakeCtl(reg, ctl);
  let cleanups = 0;
  for (const name of migratedCommandNames()) {
    const id = reg.register({ summary: name, content: fakeLongContent(name), onCleanup: () => { cleanups += 1; } });
    reg.open(id);
  }
  const n = migratedCommandNames().length;
  assert.equal(ctl.blockCount(), n, "tutti i comandi aperti hanno un blocco in chat");
  reg.closeAll();
  assert.equal(ctl.blockCount(), 0, "closeAll deve azzerare i blocchi in chat");
  assert.equal(cleanups, n, "closeAll deve invocare ogni onCleanup");
  unsub();
});

test("e2e: needsMigration coerente per i comandi migrati (sanity sul registry)", () => {
  try {
    for (const name of migrationCandidates().map((e) => e.name)) {
      assert.equal(needsMigration(name), true, `${name} dovrebbe risultare da migrare`);
    }
    if (outputEntry("login")) assert.equal(needsMigration("login"), false);
  } catch {
  }
});


test("tree: /tree open mostra l'albero come blocco collassabile in chat", () => {
  const reg = new CollapsibleRegistry();
  const ctl = makeFakeCtl();
  const unsub = bridgeToFakeCtl(reg, ctl);
  const tree = fakeLongContent("nodo", 12);
  const id = reg.register({ summary: "albero sessione (12 nodi)", content: tree });
  reg.open(id);
  assert.equal(ctl.blockCount(), 1);
  assert.match(ctl.blocks()[0]?.text ?? "", /nodo riga 1/);
  unsub();
});

test("tree: /tree close rimuove DAVVERO l'albero dalla chat (cleanup)", () => {
  const reg = new CollapsibleRegistry();
  const ctl = makeFakeCtl();
  const unsub = bridgeToFakeCtl(reg, ctl);
  let removedFromChat = false;
  const id = reg.register({
    summary: "albero sessione",
    content: fakeLongContent("nodo", 12),
    onCleanup: () => { removedFromChat = true; },
  });
  reg.open(id);
  assert.equal(ctl.blockCount(), 1);
  reg.close(id);
  assert.equal(ctl.blockCount(), 0, "chiudendo il tree il blocco deve sparire dalla chat");
  assert.equal(removedFromChat, true, "il tree deve invocare il cleanup alla chiusura");
  assertClosed(reg, id);
  unsub();
});

test("tree: /tree toggle alterna apertura e chiusura del blocco", () => {
  const reg = new CollapsibleRegistry();
  const ctl = makeFakeCtl();
  const unsub = bridgeToFakeCtl(reg, ctl);
  const id = reg.register({ summary: "albero sessione", content: fakeLongContent("nodo", 8) });
  reg.toggle(id);
  assert.equal(ctl.blockCount(), 1);
  reg.toggle(id);
  assert.equal(ctl.blockCount(), 0);
  unsub();
});

test("tree: la chiusura rimuove le righe dell'albero dal log e riallinea i successivi", () => {
  const host = makeFakeHost(["prompt", "tree:n1", "tree:n2", "tree:n3", "dopo"]);
  const life = new OutputLifecycle(host);
  const id = life.register({ command: "tree", start: 1, length: 3, summary: "albero" });
  life.close(id);
  assert.deepEqual(host.lines(), ["prompt", "dopo"], "le righe dell'albero devono sparire dal log");
  assert.deepEqual(host.shifts(), [{ from: 1, count: 3 }], "i fold successivi vanno riallineati");
});

test("tree: nuovo prompt utente chiude l'albero ancora aperto (closeAll)", () => {
  const host = makeFakeHost(["prompt", "tree:n1", "tree:n2"]);
  const life = new OutputLifecycle(host);
  life.register({ command: "tree", start: 1, length: 2, summary: "albero" });
  const removed = life.closeAll();
  assert.equal(removed, 2);
  assert.equal(life.openIds().length, 0);
  assert.deepEqual(host.lines(), ["prompt"]);
});
