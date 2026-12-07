import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStatusLine, buildTerminalHeader } from "../src/tui/status-line.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { beginActivity, __resetActivities } from "../src/gobidgroup/activity-status.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

const plain: TuiTheme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("background status counts active commands only, in every language", () => {
  const previous = getLanguage();
  try {
    for (const [language, expected] of [
      ["it", "2 shell attive"], ["en", "2 shells running"],
      ["es", "2 shells activas"], ["de", "2 Shells aktiv"],
    ] as const) {
      setLanguage(language);
      const line = buildStatusLine({ model: "m", cwd: "/a/b", regno: null,
        bg: { running: 2, total: 17 }, width: 120 }, plain, { order: ["bg"] });
      assert.ok(line.includes(expected));
      assert.match(line, /\/shell/);
      assert.doesNotMatch(line, /17|\p{Extended_Pictographic}/u);
    }
  } finally {
    setLanguage(previous);
  }
  for (const total of [0, 17]) {
    const empty = buildStatusLine({ model: "m", cwd: "/a/b", regno: null,
      bg: { running: 0, total }, width: 120 }, plain, { order: ["bg"] });
    assert.doesNotMatch(empty, /bg/);
  }
});

test("testata terminale: identita' e contesto distinti senza sigle tecniche", () => {
  const lines = buildTerminalHeader({
    model: "claude-code/claude-opus-4-8",
    provider: "Claude Code",
    cwd: "/home/x/progetto",
    vibeMode: "auto",
    permissions: "auto",
    contextTokens: 30000,
    contextWindow: 1_000_000,
    regno: null,
    width: 120,
  }, plain);
  const header = lines.join("\n");
  assert.match(header, /TALOS/);
  assert.doesNotMatch(header, /claude-opus-4-8/);
  assert.match(header, /progetto/);
  assert.match(header, /Revisione automatica/);
  assert.equal(lines.length, 1);
  assert.doesNotMatch(header, /WORKSPACE|MODEL/);
  assert.match(header, /GOBIDGROUP TALOS · progetto/);
  assert.doesNotMatch(header, /\/commands|\/config/);
});

test("status line: mostra il contesto operativo senza duplicare la testata", () => {
  const line = buildStatusLine({
    model: "claude-code/claude-opus-4-8",
    cwd: "/home/x/progetto",
    contextTokens: 30000,
    contextWindow: 1_000_000,
    regno: null,
    width: 120,
  }, plain, { order: ["ctx"] });
  assert.doesNotMatch(line, /claude-opus-4-8/);
  assert.match(line, /ctx~ 30\.000\/1M 3%/);
});

test("status line: la percentuale del contesto si misura sulla soglia di auto-compact", () => {
  const line = buildStatusLine({
    model: "m", cwd: "/a/b", contextTokens: 200_000, contextWindow: 1_000_000, contextAutoCompactAt: 400_000, regno: null, width: 120,
  }, plain, { order: ["ctx"] });
  assert.match(line, /ctx~ 200\.000\/1M 50%/);
});

test("status line: pulsante attività con avanzamento e Ctrl+G", () => {
  const line = buildStatusLine({
    model: "m", cwd: "/a/b", regno: { done: 2, total: 4, castles: 1 }, width: 120,
  }, plain, 0);
  assert.match(line, /\[ Attività 2\/4 \]/);
  assert.match(line, /talos-tasks:open/);
  assert.match(line, /Ctrl\+G/);
});

test("status line: segmento improve assente quando nessuna attivita'", () => {
  __resetActivities();
  const line = buildStatusLine({ model: "m", cwd: "/a/b", regno: null, width: 200 }, plain, 0);
  assert.doesNotMatch(line, /auto-miglioramento/);
});

test("status line: segmento improve compare quando l'attivita' e' attiva", () => {
  __resetActivities();
  const end = beginActivity("improve", "auto-miglioramento (memory-os)");
  try {
    const line = buildStatusLine({ model: "m", cwd: "/a/b", regno: null, width: 200 }, plain, 0);
    assert.match(line, /auto-miglioramento \(memory-os\)/);
  } finally {
    end();
  }
  const after = buildStatusLine({ model: "m", cwd: "/a/b", regno: null, width: 200 }, plain, 0);
  assert.doesNotMatch(after, /auto-miglioramento/);
});

test("status line: su larghezza piccola scarta i segmenti meno importanti", () => {
  const order = { order: ["model", "ctx", "effort", "vibe", "dir"] };
  const wide = buildStatusLine({ model: "opus", cwd: "/a/b", effort: "high", contextTokens: 1, contextWindow: 100, regno: { done: 1, total: 2, castles: 1 }, width: 200 }, plain, order);
  const narrow = buildStatusLine({ model: "opus", cwd: "/a/b", effort: "high", contextTokens: 1, contextWindow: 100, regno: { done: 1, total: 2, castles: 1 }, width: 24 }, plain, order);
  assert.ok(narrow.length < wide.length);
  assert.match(narrow, /opus/);
});
