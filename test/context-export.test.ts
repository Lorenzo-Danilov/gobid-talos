import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextNumbers, runContextExport } from "../src/tui/context-export.js";
import type { ContextReading } from "../src/tui/context-meter.js";
import type { ContextSettingsSummary } from "../src/tui/context-commands.js";

const MARKER = "TESTO-RISERVATO";
const reading = { tokens: 50_000, window: 200_000, nodes: 12, archived: [{ tokens: 700, title: MARKER }, { tokens: 300 }], model: MARKER, focus: MARKER,
  mission: MARKER, pins: [MARKER], parts: [{ key: "messages", tokens: 30_000, label: MARKER }, { key: "tools", tokens: 12_000 }, { key: "system", tokens: 8_000 }] } as unknown as ContextReading;
const settings = { usable: 180_000, autoCompactAt: 150_000, checkpointAt: null, route: MARKER } as unknown as ContextSettingsSummary;

test("context numbers carry only counts", () => {
  const numbers = contextNumbers(reading, settings);
  assert.equal(numbers.usedPercent, 25);
  assert.equal(numbers.freeTokens, 150_000);
  assert.equal(numbers.archivedTokens, 1000);
  assert.equal(numbers.mcpTokens, 0);
  assert.equal(numbers.checkpointAtTokens, null);
  for (const value of Object.values(numbers)) assert.ok(value === null || typeof value === "number");
});

test("the file is private, never overwritten and holds no conversation text", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-context-export-")), numbers = contextNumbers(reading, settings), now = new Date("2026-01-02T03:04:05Z");
  assert.equal(runContextExport("", numbers, cwd, now).failed, false);
  assert.equal(runContextExport("json conteggi.json", numbers, cwd, now).failed, false);
  assert.equal(runContextExport("json conteggi.json", numbers, cwd, now).failed, true);
  const markdown = readFileSync(join(cwd, "talos-context-2026-01-02.md"), "utf8"), json = readFileSync(join(cwd, "conteggi.json"), "utf8");
  assert.match(markdown, /\| 50000 \|/);
  assert.deepEqual(JSON.parse(json).context, numbers);
  assert.ok(!markdown.includes(MARKER) && !json.includes(MARKER));
  if (process.platform !== "win32") assert.equal(statSync(join(cwd, "conteggi.json")).mode & 0o777, 0o600);
});
