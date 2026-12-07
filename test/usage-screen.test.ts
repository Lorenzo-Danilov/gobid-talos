import { test } from "node:test";
import assert from "node:assert/strict";
import { readRouterWallet, UsageScreen } from "../src/tui/usage-screen.js";
import { CostTracker } from "../src/tui/cost-tracker.js";
import { SessionUsageState } from "../src/tui/session-usage.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

test("wallet separates restricted account balance from accessible key spend and never exposes response secrets", async () => {
  const requests: string[] = [];
  const fetcher = (async (url: string) => {
    requests.push(url);
    return url.endsWith("/credits") ? new Response("private secret", { status: 403 })
      : Response.json({ data: { usage: 12.5, limit_remaining: 8, usage_daily: 1 } });
  }) as typeof fetch;
  const wallet = await readRouterWallet({ OPENROUTER_API_KEY: "test-secret", TALOS_NO_GLOBAL_CONFIG: "1" }, fetcher);
  assert.equal(wallet.key?.["usage"], 12.5);
  assert.equal(wallet.credits, undefined);
  assert.ok(wallet.creditsError);
  assert.doesNotMatch(JSON.stringify(wallet), /private secret|test-secret/);
  assert.equal(requests.length, 2);
});
test("dashboard fills viewport, scrolls through all providers and preserves unavailable quotas", () => {
  const state = new SessionUsageState(new CostTracker(() => ({ known: false, inputCost: 0, outputCost: 0, totalCost: 0 })));
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const screen = new UsageScreen({ state, model: "openai/test", name: "chat", theme, env: {}, refresh() {},
    providers: Array.from({ length: 12 }, (_, i) => ({ id: `provider-${i}` })) });
  for (const width of [24, 80, 180]) {
    const frame = screen.render(width, 24);
    assert.equal(frame.length, 24);
    assert.ok(frame.every(row => terminalWidth(row) < width));
  }
  screen.key("", { name: "tab" });
  screen.render(80, 24);
  screen.key("", { name: "end" });
  assert.match(screen.render(80, 24).join("\n"), /provider-11/);
  assert.equal(screen.key("", { name: "escape" }), "close");
});

test("usage panel separates header, search and footer and filters without consuming refresh text", () => {
  const state = new SessionUsageState(new CostTracker(() => ({ known: false, inputCost: 0, outputCost: 0, totalCost: 0 })));
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const screen = new UsageScreen({ state, model: "test", name: "chat", theme, env: {}, refresh() {},
    providers: [{ id: "provider-one" }, { id: "provider-two" }] });
  const frame = screen.render(80, 24);
  assert.match(frame[0]!, /\/usage/);
  for (const index of [1, 4, 21]) assert.match(frame[index]!, /─/);
  screen.key("", { name: "tab" });
  screen.key("provider-two", {});
  const filtered = screen.render(80, 24);
  assert.match(filtered[3]!, /provider-two/);
  assert.match(filtered.slice(5, 21).join("\n"), /provider-two/);
  assert.doesNotMatch(filtered.slice(5, 21).join("\n"), /provider-one/);
  screen.key("", { ctrl: true, name: "u" });
  assert.match(screen.render(80, 24).join("\n"), /provider-one/);
});

test("provider filtering retains quota context and shows each window once", () => {
  const state = new SessionUsageState(new CostTracker(() => ({ known: false, inputCost: 0, outputCost: 0, totalCost: 0 })));
  const now = Date.now();
  state.limits.set("claude-code", { providerId: "claude-code", capturedAt: now, windows: [
    { id: "5h", label: "Limite 5 ore", utilization: .25, resetAt: now + 3600000 },
    { id: "7d", label: "Settimanale", utilization: .42, resetAt: now + 86400000 },
    { id: "unified", label: "Unified" },
  ] });
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const screen = new UsageScreen({ state, model: "test", name: "chat", theme, env: {}, refresh() {},
    providers: [{ id: "claude-code", label: "Claude Code" }, { id: "ollama", label: "Ollama" }] });
  screen.key("", { name: "tab" });
  screen.key("Claude", {});
  const text = screen.render(110, 30).join("\n");
  assert.match(text, /Claude Code/);
  assert.match(text, /75%/);
  assert.match(text, /58%/);
  assert.match(text, /Reset/);
  assert.doesNotMatch(text, /Ollama/);
  assert.equal((text.match(/Unified/g) ?? []).length, 1);
  assert.match(text, /181;139;163/);
  assert.match(text, /143;179;153/);
});

test("usage sections support pointer, keyboard and narrow terminal layouts", () => {
  const state = new SessionUsageState(new CostTracker(() => ({ known: false, inputCost: 0, outputCost: 0, totalCost: 0 })));
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const screen = new UsageScreen({ state, model: "test", name: "chat", theme, env: {}, refresh() {}, providers: [] });
  screen.render(100, 24);
  assert.equal(screen.pointer(15, 2, true), true);
  assert.match(screen.render(100, 24)[22]!, /Provider/);
  screen.key("", { name: "right" });
  for (const width of [10, 24, 54, 80, 180]) {
    const frame = screen.render(width, 24);
    assert.equal(frame.length, 24);
    assert.ok(frame.every(row => terminalWidth(row) < width));
  }
  screen.key("", { name: "tab", shift: true });
  assert.match(screen.render(100, 24)[22]!, /Provider/);
});

test("session and model views keep cumulative counts accurate and bounded with real usage", () => {
  const cost = new CostTracker(() => ({ known: false, inputCost: 0, outputCost: 0, totalCost: 0 }));
  cost.record("anthropic/claude-test", { inputTokens: 115, cacheReadTokens: 21859, cacheWriteTokens: 17330, outputTokens: 275 });
  const state = new SessionUsageState(cost);
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const screen = new UsageScreen({ state, model: "anthropic/claude-test", name: "chat", theme, env: {}, refresh() {}, providers: [] });
  const frame = screen.render(100, 30).map(plainText).join("\n");
  assert.match(frame, /39\.579/);
  assert.match(frame, /21\.859/);
  assert.match(frame, /17\.330/);
  screen.key("", { name: "left" });
  assert.match(screen.render(100, 30).map(plainText).join("\n"), /anthropic\/claude-test/);
  for (const width of [10, 24, 54, 80, 180]) {
    const modelFrame = screen.render(width, 24);
    assert.equal(modelFrame.length, 24);
    assert.ok(modelFrame.every(row => terminalWidth(row) < width));
  }
});
