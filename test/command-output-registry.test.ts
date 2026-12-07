import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_COMMANDS } from "../src/tui/commands.js";
import {
  outputEntries,
  outputEntry,
  isNavigable,
  navigableCommands,
  nonNavigableCommands,
  migrationCandidates,
  needsMigration,
  outputRegistrySummary,
  type OutputKind,
} from "../src/tui/command-output-registry.js";

const VALID_KINDS: readonly OutputKind[] = ["navigable", "static", "transient", "none"];

test("copertura: una voce per ogni comando builtin canonico, e solo quelli", () => {
  const canonical = BUILTIN_COMMANDS.map((c) => c.name).sort();
  const entries = outputEntries().map((e) => e.name).sort();
  assert.deepEqual(entries, canonical, "il registro copre esattamente i comandi builtin");
});

test("ogni voce ha campi coerenti", () => {
  for (const e of outputEntries()) {
    assert.ok(e.name.length > 0, "nome non vuoto");
    assert.ok(VALID_KINDS.includes(e.output), `output valido: ${e.output}`);
    assert.equal(typeof e.argDependent, "boolean");
    assert.equal(typeof e.longOutput, "boolean");
    assert.ok(e.note.length > 0, "nota presente");
    const builtin = BUILTIN_COMMANDS.find((c) => c.name === e.name);
    assert.ok(builtin, "comando builtin esistente");
    assert.equal(e.category, builtin?.category, `categoria coerente per ${e.name}`);
  }
});

test("outputEntry risolve nome canonico e alias", () => {
  assert.equal(outputEntry("help")?.name, "help");
  assert.equal(outputEntry("themes")?.name, "theme", "alias themes -> theme");
  assert.equal(outputEntry("castello")?.name, "todo", "alias storico -> todo");
  assert.equal(outputEntry("warm")?.name, "collab", "alias warm -> collab");
  assert.equal(outputEntry("exit")?.name, "quit", "alias exit -> quit");
  assert.equal(outputEntry("inesistente"), undefined);
});

test("classificazione navigabile attesa", () => {
  for (const n of ["commands", "models", "theme", "effort", "piano", "regno", "kingdoms", "resume", "expand", "model", "help", "login", "config", "sessions", "tree", "bg", "rename", "plugins", "hook", "rewind"]) {
    assert.ok(isNavigable(n), `${n} navigabile`);
  }
  for (const n of ["copy", "compact"]) {
    assert.ok(!isNavigable(n), `${n} non navigabile`);
  }
  assert.equal(outputEntry("quit")?.output, "none");
});

test("navigable + nonNavigable partizionano l'inventario", () => {
  const nav = navigableCommands().length;
  const non = nonNavigableCommands().length;
  assert.equal(nav + non, outputEntries().length);
  assert.ok(navigableCommands().every((e) => e.output === "navigable"));
  assert.ok(nonNavigableCommands().every((e) => e.output !== "navigable"));
});

test("migrationCandidates: solo static + longOutput, esposti come interfaccia da migrare", () => {
  const cands = migrationCandidates().map((e) => e.name).sort();
  assert.deepEqual(cands, []);
  for (const e of migrationCandidates()) {
    assert.equal(e.output, "static");
    assert.ok(e.longOutput, `${e.name} ha output lungo`);
  }
  for (const n of cands) assert.ok(needsMigration(n), `${n} da migrare`);
  assert.ok(!needsMigration("login"));
  assert.ok(!needsMigration("compact"));
  assert.ok(!needsMigration("help"));
  assert.ok(!needsMigration("quit"));
});

test("summary: numeri coerenti", () => {
  const s = outputRegistrySummary();
  assert.equal(s.total, outputEntries().length);
  assert.equal(s.navigable, navigableCommands().length);
  assert.equal(s.toMigrate, migrationCandidates().length);
  assert.equal(s.navigable + s.static + s.transient + s.none, s.total);
});
