import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { sweepSessionTemp, talosTempRoot } from "../src/core/session-temp.js";
import { createCostTracker } from "../src/tui/cost-binding.js";
import { renderBlockLogo } from "../src/tui/logo.js";
import { talosArtwork } from "../src/tui/talos-art.js";
import { TALOS_ART_ROWS } from "../src/tui/talos-art-rows.js";
import { TALOS_ART_OPTIONS } from "../src/tui/talos-art-options.js";
import { TALOS_LOGO_SVG } from "../src/tui/talos-art-data.js";

const DAY = 86_400_000;

test("repl carica i menu solo quando vengono aperti", () => {
  const source = readFileSync(new URL("../src/tui/repl.ts", import.meta.url), "utf8");
  const staticValueImports = [...source.matchAll(/^import\s+(?!type\b)[^\n]*from\s+"([^"]+)";$/gm)].map(match => match[1]);
  for (const lazy of ["./plugins-menu.js", "./hooks-menu.js", "./memory-menu.js", "./usage-entry-screen.js", "./import-menu.js", "../gobidgroup/kingdom-run.js", "./mcp-auth-menu.js"]) {
    assert.ok(!staticValueImports.includes(lazy), lazy);
    assert.ok(source.includes(`import("${lazy}")`), lazy);
  }
});

test("il logo precalcolato coincide con il rendering dell'SVG", () => {
  assert.deepEqual([...TALOS_ART_ROWS], [...renderBlockLogo(TALOS_LOGO_SVG, TALOS_ART_OPTIONS)]);
  assert.equal(talosArtwork(30), TALOS_ART_ROWS);
  assert.deepEqual(talosArtwork(29), []);
});

test("il registro dei costi non si carica alla creazione ma quando lo pianifica l'avvio", async () => {
  let loads = 0, scheduled: (() => void) | undefined;
  const tracker = createCostTracker({}, async () => {
    loads += 1;
    return { estimateCost: () => ({ inputCost: 1, outputCost: 0, totalCost: 1, known: true }) };
  }, (start) => { scheduled = start; });
  assert.equal(loads, 0);
  assert.ok(scheduled);
  scheduled();
  scheduled();
  assert.equal(loads, 1);
  await new Promise((resolve) => setImmediate(resolve));
  tracker.record("m", { inputTokens: 10, outputTokens: 0 });
  assert.equal(tracker.snapshot("m").anyPriced, true);
});

test("una stima prima del caricamento pianificato avvia il registro una sola volta", () => {
  let loads = 0, scheduled: (() => void) | undefined;
  const tracker = createCostTracker({}, async () => { loads += 1; return null; }, (start) => { scheduled = start; });
  tracker.record("m", { inputTokens: 10, outputTokens: 0 });
  tracker.record("m", { inputTokens: 10, outputTokens: 0 });
  scheduled?.();
  assert.equal(loads, 1);
  assert.equal(tracker.snapshot("m").anyPriced, false);
});

test("bootstrap non pulisce le cartelle temporanee prima del primo frame", async () => {
  const base = mkdtempSync(join(tmpdir(), "talos-deferred-"));
  const cwd = join(base, "work");
  mkdirSync(cwd);
  const env = { ...process.env, HOME: base, TALOS_HOME: join(base, "home"), TALOS_CONFIG_DIR: join(base, "home"), TALOS_TMPDIR: join(base, "tmp"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const orphan = join(talosTempRoot(env), "repo-0123456789abcdef01234567", "s-orfana");
  mkdirSync(orphan, { recursive: true });
  writeFileSync(join(orphan, "nota.txt"), "x");
  const old = new Date(Date.now() - 3 * DAY);
  utimesSync(join(orphan, "nota.txt"), old, old);
  utimesSync(orphan, old, old);
  const harness = await bootstrap({ cwd, env });
  try {
    assert.ok(existsSync(orphan));
  } finally {
    harness.dispose();
  }
  assert.equal(sweepSessionTemp(env, { cwd }).removed, 1);
  assert.equal(existsSync(orphan), false);
  rmSync(base, { recursive: true, force: true });
});
