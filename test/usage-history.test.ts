import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readUsageHistory, usageDay } from "../src/tui/usage-history.js";
import { usageOverviewBlocks, usageStreaks } from "../src/tui/usage-overview.js";
import { UsageScreen } from "../src/tui/usage-screen.js";
import { SessionUsageState } from "../src/tui/session-usage.js";
import { CostTracker } from "../src/tui/cost-tracker.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const now = new Date(2026, 10, 6, 12).getTime();
const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
const entry = (id: string, sessionId = "s-one", at = now) => ({ id, sessionId, at, providerId: "claude-code", model: "claude-code/claude-test",
  requestStartedAt: at - 1200, usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 300, cacheWriteTokens: 40 } });
const line = (data: unknown) => JSON.stringify({ type: "usage", data }) + "\n";

test("analytics streams metadata, deduplicates collaborators and legacy records and skips message payloads", async () => {
  const directory = mkdtempSync(join(tmpdir(), "talos-analytics-"));
  mkdirSync(join(directory, "usage"));
  writeFileSync(join(directory, "one.jsonl"), JSON.stringify({ message: "x".repeat(400000) }) + "\n" + line(entry("one")) + line(entry("two", "s-two")));
  writeFileSync(join(directory, "two.jsonl"), line(entry("two", "s-two")) + '{"type":"usage","data":invalid}\n');
  writeFileSync(join(directory, "usage", "old.jsonl"), JSON.stringify(entry("one")) + "\n" + JSON.stringify(entry("three")) + "\n");
  writeFileSync(join(directory, "side.rooms.jsonl"), line(entry("ignored")));
  const outside = join(mkdtempSync(join(tmpdir(), "talos-outside-")), "source.jsonl");
  writeFileSync(outside, line(entry("outside")));
  symlinkSync(outside, join(directory, "link.jsonl"));
  const history = await readUsageHistory(directory);
  assert.equal(history.calls, 3);
  assert.equal(history.tokens, 1380);
  assert.equal(history.sessions, 2);
  assert.equal(history.days.get(usageDay(now)), 1380);
  assert.equal(history.longestRequestMs, 1200);
  assert.equal(history.incomplete, true);
});

test("analytics counts active-day streaks across local dates and renders an adaptive calendar", () => {
  const days = new Map([["2026-11-02", 10], ["2026-11-03", 20], ["2026-11-04", 40], ["2026-11-06", 80]]);
  assert.deepEqual(usageStreaks(days, now), { current: 1, longest: 3 });
  assert.deepEqual(usageStreaks(new Map([["2026-11-05", 1]]), now), { current: 1, longest: 1 });
  for (const width of [18, 42, 100]) {
    const blocks = usageOverviewBlocks({ tokens: 150, calls: 4, sessions: 2, missing: 0, incomplete: false, days,
      providers: new Map(), models: new Map(), longestRequestMs: 0 }, width, theme, false, now);
    const activity = blocks[1]!;
    assert.match(plainText(activity.rows.join("\n")), /■/);
    assert.ok(activity.rows.every(row => terminalWidth(row) <= width));
    assert.ok(activity.rows.slice(2, 9).every(row => !plainText(row).includes("…")));
    assert.match(plainText(blocks[0]!.rows.join("\n")), /150/);
  }
});

test("analytics overview opens before session tables and supports its fourth tab", () => {
  const state = new SessionUsageState(new CostTracker(() => ({ known: false, inputCost: 0, outputCost: 0, totalCost: 0 })));
  const screen = new UsageScreen({ state, model: "test", name: "chat", theme, env: {}, refresh() {}, providers: [], analytics: true });
  for (const width of [24, 50, 100, 180]) {
    const frame = screen.render(width, 48);
    assert.equal(frame.length, 48);
    assert.ok(frame.every(row => terminalWidth(row) < width));
    assert.match(plainText(frame.join("\n")), /GOBIDGROUP TALOS/);
  }
  screen.key("", { name: "left" });
  assert.match(plainText(screen.render(100, 24).join("\n")), /Nessuna chiamata/);
  const quotas = new UsageScreen({ state, model: "test", name: "chat", theme, env: {}, refresh() {}, providers: [{ id: "ollama" }], analytics: true, initialSection: 2 });
  assert.match(plainText(quotas.render(100, 24).join("\n")), /ollama/);
});

test("usage opens a compact choice first and Escape returns from analytics to that menu", async () => {
  const { UsageEntryScreen } = await import("../src/tui/usage-entry-screen.js");
  const state = new SessionUsageState(new CostTracker(() => ({ known: false, inputCost: 0, outputCost: 0, totalCost: 0 })));
  const screen = new UsageEntryScreen({ state, model: "test", name: "chat", theme, env: {}, refresh() {}, providers: [{ id: "ollama" }] });
  const frame = screen.render(80, 30);
  assert.equal(frame.length, 30);
  assert.match(plainText(frame.join("\n")), /Visualizza analitiche/);
  assert.doesNotMatch(plainText(frame.join("\n")), /Token registrati/);
  screen.key("", { name: "return" });
  assert.match(plainText(screen.render(80, 48).join("\n")), /Token registrati/);
  screen.key("", { name: "escape" });
  assert.match(plainText(screen.render(80, 30).join("\n")), /Visualizza analitiche/);
  screen.key("2", {});
  assert.match(plainText(screen.render(80, 30).join("\n")), /ollama/);
  screen.key("", { name: "escape" });
  screen.render(80, 30);
  assert.equal(screen.pointer(5, 24, true), true);
  assert.match(plainText(screen.render(80, 48).join("\n")), /Token registrati/);
  screen.key("", { name: "escape" });
  assert.equal(screen.key("", { name: "escape" }), "close");
});
