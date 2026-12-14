import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionSidebarRows } from "../src/tui/session-sidebar.js";
import { SessionSidebarSource } from "../src/tui/session-sidebar-source.js";
import { contextParts } from "../src/tui/context-meter.js";
import { makeTheme } from "../src/tui/branding.js";
import { buildConfig } from "../src/core/config.js";
import { plainText } from "../src/tui/terminal-text.js";

const theme = makeTheme(buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } }).ui);
const context = {
  tokens: 94_300, percent: 9, window: 1_000_000, archived: 12_000,
  parts: [{ key: "messages" as const, tokens: 50_100 }, { key: "tools" as const, tokens: 16_100 }, { key: "mcp" as const, tokens: 13_400 }, { key: "system" as const, tokens: 14_700 }],
  compaction: { enabled: true, requested: 0, at: 967_000 },
};
const groups = [{ title: "L", tasks: [{ id: "T01", title: "a", status: "pending" }] }] as never;
const data = { title: "s", context, mcp: [], groups };

test("the context section has a details button; open, it lists the token categories, buffer, free space and the auto-compact button", () => {
  const closed = sessionSidebarRows(data, 44, theme).map(row => plainText(row).trim());
  assert.ok(closed.some(row => /Dettagli|Details/.test(row)));
  assert.ok(!closed.some(row => /Messaggi|Messages/.test(row)));
  const raw = sessionSidebarRows({ ...data, contextDetails: true }, 44, theme);
  const open = raw.map(row => plainText(row).trim());
  for (const label of [/^■ (Messaggi|Messages)\s+50\.1k\s+5\.0%$/, /^■ (Strumenti di sistema|System tools)\s+16\.1k\s+1\.6%$/, /^■ (Strumenti MCP|MCP tools)\s+13\.4k\s+1\.3%$/,
    /^■ (Prompt di sistema|System prompt)\s+14\.7k\s+1\.5%$/, /^■ (Buffer compattazione|Compaction buffer)\s+33k\s+3\.3%$/, /^□ (Spazio libero|Free space)\s+872\.7k\s+87\.3%$/])
    assert.ok(open.some(row => label.test(row)), String(label));
  assert.ok(open.some(row => /\[ (Automatico|Automatic) · 967k ▾ \]/.test(row)));
  assert.ok(raw.some(row => row.includes("talos-context:compaction")));
  assert.ok(raw.some(row => row.includes("talos-sidebar:toggle:context")));
  assert.ok(raw.every(row => plainText(row).length <= 44));
});

test("without todos the details stay open and the toggle button is hidden", () => {
  const raw = sessionSidebarRows({ ...data, groups: [] }, 44, theme);
  const text = raw.map(row => plainText(row).trim());
  assert.ok(text.some(row => /^■ (Messaggi|Messages)/.test(row)));
  assert.ok(!text.some(row => /Nascondi dettagli|Hide details|Dettagli contesto|Context details/.test(row)));
  assert.ok(!raw.some(row => row.includes("talos-sidebar:toggle:context")));
  assert.ok(raw.some(row => row.includes("talos-context:compaction")));
});

test("MCP schemas are split from the other tools and history slices count as messages", () => {
  const parts = contextParts([{ key: "tools", tokens: 300 }, { key: "history-text", tokens: 50 }, { key: "history-tool-results", tokens: 70 }, { key: "system-other", tokens: 20 }], 120);
  assert.deepEqual(parts, [{ key: "messages", tokens: 120 }, { key: "tools", tokens: 180 }, { key: "mcp", tokens: 120 }, { key: "system", tokens: 20 }]);
});

test("the details open temporarily and close by themselves", () => {
  let now = 0, refreshed = 0;
  const timers: (() => void)[] = [];
  const source = new SessionSidebarSource({ title: () => "s", started: () => true, cwd: () => "/tmp", branch: async () => null,
    context: () => ({ tokens: 100, window: 1000 }), cost: () => 0, mcp: () => [], groups: () => [], refresh: () => { refreshed++; },
    now: () => now, schedule: callback => { timers.push(callback); } });
  assert.equal(source.toggle("context"), true);
  assert.equal(source.data().contextDetails, true);
  now = 61_000;
  timers.forEach(callback => callback());
  assert.equal(source.data().contextDetails, false);
  assert.equal(refreshed, 1);
  source.toggle("context"); source.toggle("context");
  assert.equal(source.data().contextDetails, false);
});