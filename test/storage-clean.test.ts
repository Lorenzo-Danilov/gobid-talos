import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { defaultSessionDir } from "../src/core/env-paths.js";
import { cleanStorage, renderStorageCleanReport, runStorageCommand } from "../src/core/storage-clean.js";
import { legacySession } from "./sessioni-legacy-fixture.js";

const DAY = 86_400_000;

function listing(root: string): string[] {
  const out: string[] = [];
  const walk = (path: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      out.push(`${child}:${lstatSync(child).mtimeMs}`);
      if (entry.isDirectory()) walk(child);
    }
  };
  walk(root);
  return out.sort();
}

function scenario() {
  const config = mkdtempSync(join(tmpdir(), "talos-clean-config-"));
  const env = { TALOS_CONFIG_DIR: config, TALOS_NO_GLOBAL_CONFIG: "1" };
  const testDir = (prefix: string, keepCwd: boolean) => {
    const cwd = mkdtempSync(join(tmpdir(), prefix));
    const sessions = defaultSessionDir(cwd, env);
    mkdirSync(join(sessions, "usage"), { recursive: true });
    writeFileSync(join(sessions, "s-t.jsonl"), "{}\n");
    writeFileSync(join(sessions, "usage", "s-t.jsonl"), "{}\n");
    if (!keepCwd) rmSync(cwd, { recursive: true, force: true });
    return dirname(sessions);
  };
  const gone = testDir("talos-team-runtime-", false);
  const alive = testDir("talos-inbox-", true);
  const foreign = testDir("talos-life-", false);
  writeFileSync(join(foreign, "sessions", "user-profile.json"), "{}");
  const work = mkdtempSync(join(tmpdir(), "progetto-vero-"));
  const real = defaultSessionDir(work, env);
  legacySession(real, "s-vera", work);
  const old = new Date(Date.now() - 10 * DAY);
  for (const entry of readdirSync(real, { recursive: true }) as string[]) utimesSync(join(real, entry), old, old);
  const empty = join(config, "projects", `vuoto-${"a".repeat(24)}`);
  mkdirSync(join(empty, "sessions"), { recursive: true });
  writeFileSync(join(empty, "sessions", ".legacy-import.json"), "{}");
  for (const path of [join(empty, "sessions"), empty]) utimesSync(path, old, old);
  return { config, env, gone, alive, foreign, real, empty, old };
}

test("storage clean --dry-run: report completo e nessuna modifica su disco", () => {
  const s = scenario();
  const before = listing(s.config);
  const report = cleanStorage(s.env, { dryRun: true });
  assert.deepEqual(listing(s.config), before);
  assert.deepEqual(report.testProjects.map((p) => p.name), [basename(s.gone)]);
  assert.deepEqual(report.keptTestProjects.map((p) => p.reason).sort(), ["cwd ancora esistente", "file sconosciuto user-profile.json"]);
  assert.deepEqual(report.compacted.map((c) => c.id).sort(), ["s-t", "s-t", "s-vera"]);
  assert.deepEqual(report.emptyProjects, [basename(s.empty)]);
  const text = renderStorageCleanReport(report);
  assert.match(text, /^\[prova\]/);
  assert.match(text, /da rimuovere: 1 \(2 file/);
});

test("storage clean: rimuove i test orfani, compatta le sessioni vecchie e i progetti vuoti", () => {
  const s = scenario();
  const dry = cleanStorage(s.env, { dryRun: true });
  const report = cleanStorage(s.env);
  assert.equal(existsSync(s.gone), false);
  assert.equal(existsSync(s.alive), true);
  assert.equal(existsSync(s.foreign), true, "dati non di sessione: la cartella resta");
  assert.equal(existsSync(s.empty), false);
  assert.deepEqual(readdirSync(s.real).sort(), [".context-frames.jsonl", "project-x.tuner.json", "s-vera", "s-vera.jsonl"]);
  assert.ok(Math.abs(lstatSync(join(s.real, "s-vera.jsonl")).mtimeMs - s.old.getTime()) < 5_000);
  assert.equal(report.filesAfter, dry.filesAfter, "la stima del dry-run coincide");
  const again = cleanStorage(s.env, { dryRun: true });
  assert.equal(again.testProjects.length, 0);
  assert.equal(again.compacted.length, 0);
});

test("storage: argomenti del sottocomando", () => {
  const s = scenario();
  const out: string[] = [];
  assert.equal(runStorageCommand([], s.env, (t) => out.push(t)), 0);
  assert.match(out.pop()!, /talos storage clean/);
  assert.equal(runStorageCommand(["clean", "--forza"], s.env, (t) => out.push(t)), 2);
  assert.equal(runStorageCommand(["clean", "--dry-run", "--json"], s.env, (t) => out.push(t)), 0);
  assert.equal(JSON.parse(out.pop()!).dryRun, true);
  assert.equal(existsSync(s.gone), true);
});
