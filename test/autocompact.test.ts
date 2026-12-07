import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { contextWindowFor, planCompactionMove } from "../src/core/compaction.js";
import { buildConfig } from "../src/core/config.js";
import { autoCompactThreshold, contextPolicy, workingContextLimits } from "../src/core/context-policy.js";
import { maxInputFor, resolveMaxTokens } from "../src/core/model-limits.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { Session } from "../src/core/session.js";
import type { AgentEvent, CompleteInput, ModelTurn, Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { autoCompactNotice, autoCompactPercentLeft } from "../src/tui/context-bar.js";

function threshold(model: string, env: NodeJS.ProcessEnv = {}) {
  const limits = workingContextLimits(contextPolicy(env), contextWindowFor(model), 16_384,
    resolveMaxTokens(0, model), maxInputFor(model));
  return { ...limits, fraction: contextPolicy(env).autoCompactFraction };
}

function move(tokens: number, limits: { active: number; fraction: number }, enabled = true) {
  return planCompactionMove({ enabled, tokens, contextWindow: limits.active, reserveTokens: 0, inFlight: false,
    speculativeFraction: limits.fraction });
}

test("autocompact: le finestre da 1M compattano a 400k salvo soglia o percentuale scelte", () => {
  assert.equal(Math.round(autoCompactThreshold(contextPolicy({}), threshold("anthropic/claude-opus-5"))), 400_000);
  assert.equal(Math.round(autoCompactThreshold(contextPolicy({ TALOS_AUTOCOMPACT_PCT_OVERRIDE: "92" }),
    threshold("anthropic/claude-opus-5", { TALOS_AUTOCOMPACT_PCT_OVERRIDE: "92" }))), 802_240);
  assert.equal(contextPolicy({ TALOS_LARGE_WINDOW_AUTOCOMPACT: "0" }).largeWindowCap, false);
});

test("autocompact: soglia al 92% della finestra utile senza il limite delle finestre grandi", () => {
  const limits = threshold("anthropic/claude-opus-5", { TALOS_LARGE_WINDOW_AUTOCOMPACT: "0" });
  assert.equal(limits.active, 872_000);
  assert.equal(limits.fraction, 0.92);
  assert.equal(Math.round(autoCompactThreshold(contextPolicy({}), limits)), 802_240);
  assert.equal(move(800_000, limits), "none");
  assert.equal(move(805_000, limits), "speculative");
  assert.equal(move(880_000, limits), "now");

  const small = threshold("anthropic/claude-haiku-4-5");
  assert.equal(small.active, 150_000);
  assert.equal(move(137_000, small), "none");
  assert.equal(move(139_000, small), "speculative");
});

test("autocompact: TALOS_AUTOCOMPACT_PCT_OVERRIDE sposta la soglia", () => {
  assert.equal(contextPolicy({ TALOS_AUTOCOMPACT_PCT_OVERRIDE: "50" }).autoCompactFraction, 0.5);
  assert.equal(contextPolicy({ TALOS_AUTOCOMPACT_PCT_OVERRIDE: "75%" }).autoCompactFraction, 0.75);
  assert.equal(contextPolicy({ TALOS_AUTOCOMPACT_PCT_OVERRIDE: "100" }).autoCompactFraction, 1);
  const both = contextPolicy({ TALOS_AUTOCOMPACT_PCT_OVERRIDE: "60", TALOS_COMPACT_AT: "0.8" });
  assert.deepEqual([both.autoCompactFraction, both.compactAtFraction], [0.6, 0.8]);
  for (const bad of ["0", "150", "abc", "", "-5"]) {
    assert.equal(contextPolicy({ TALOS_AUTOCOMPACT_PCT_OVERRIDE: bad }).autoCompactFraction, 0.92, bad);
  }
  const limits = threshold("anthropic/claude-opus-5", { TALOS_AUTOCOMPACT_PCT_OVERRIDE: "20" });
  assert.equal(move(180_000, limits), "speculative");
  assert.equal(move(170_000, limits), "none");
});

test("autocompact: disattivabile da config (compaction.enabled o autoCompact) e da env", () => {
  const limits = threshold("anthropic/claude-opus-5");
  assert.equal(move(990_000, limits, false), "none");

  const dir = mkdtempSync(join(tmpdir(), "talos-autocompact-"));
  const env = { TALOS_CONFIG_DIR: dir } as NodeJS.ProcessEnv;
  const cwd = mkdtempSync(join(tmpdir(), "talos-autocompact-cwd-"));
  assert.equal(buildConfig({ cwd, env }).compaction.enabled, true);

  writeFileSync(join(dir, "config.json"), JSON.stringify({ autoCompact: false }));
  assert.equal(buildConfig({ cwd, env }).compaction.enabled, false);
  writeFileSync(join(dir, "config.json"), JSON.stringify({ autoCompact: false, compaction: { enabled: true } }));
  assert.equal(buildConfig({ cwd, env }).compaction.enabled, true);

  writeFileSync(join(dir, "config.json"), JSON.stringify({ autoCompact: true, compaction: { keepRecentTokens: 5000 } }));
  assert.equal(saveGlobalSettings(env, { autoCompact: false }), true);
  const saved = JSON.parse(readFileSync(join(dir, "config.json"), "utf8")) as Record<string, unknown>;
  assert.deepEqual(saved["compaction"], { keepRecentTokens: 5000, enabled: false });
  assert.equal(saved["autoCompact"], undefined);
  assert.equal(buildConfig({ cwd, env }).compaction.enabled, false);

  assert.equal(buildConfig({ cwd, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } }).compaction.enabled, false);
});

test("autocompact: indicatore TUI solo vicino alla soglia", () => {
  assert.equal(autoCompactPercentLeft(500, 1_000), null);
  assert.equal(autoCompactPercentLeft(850, 1_000), 15);
  assert.equal(autoCompactPercentLeft(1_200, 1_000), 0);
  assert.equal(autoCompactPercentLeft(900, undefined), null, "disattivata: niente indicatore");
  assert.match(autoCompactNotice(15, 120), /15%/);
});

test("autocompact: scatta davvero nel loop e porta il riassunto all'host", async () => {
  const SUMMARIZER = /compressore di contesto Danilov/;
  const calls: CompleteInput[] = [];
  const provider: Provider = {
    id: "fake",
    models: [],
    async complete(input: CompleteInput): Promise<ModelTurn> {
      calls.push(input);
      if (SUMMARIZER.test(input.system ?? "")) return { text: "RIASSUNTO-AUTO del lavoro fatto.", toolCalls: [], stopReason: "end" };
      return { text: "fatto", toolCalls: [], stopReason: "end" };
    },
  };
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv;
  const cwd = mkdtempSync(join(tmpdir(), "talos-autocompact-loop-"));
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "auto-loop");
  session.append({ role: "user", content: [{ type: "text", text: "lavoro vecchio ".repeat(600) }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "risposta vecchia ".repeat(600) }] });
  const events: AgentEvent[] = [];
  await runTurn({
    provider, tools: new ToolRegistry(), session, env, confirm: async () => true,
    config: { ...config, system: "Base", contextWindow: 8_000,
      compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false } },
  }, "continua", (event) => events.push(event), new AbortController().signal);
  const compacted = events.find((event): event is Extract<AgentEvent, { type: "compacted" }> => event.type === "compacted");
  assert.ok(compacted, "la compattazione automatica deve scattare oltre la soglia");
  assert.equal(compacted.summary?.includes("RIASSUNTO-AUTO"), true);
  assert.ok(events.some((event) => event.type === "compacting"));
  assert.ok(session.lastCompaction);
  const ledger = events.find((event): event is Extract<AgentEvent, { type: "context_window" }> => event.type === "context_window")?.ledger;
  assert.ok(ledger?.autoCompactAt && ledger.autoCompactAt > 0 && ledger.autoCompactAt < 8_000);

  const off: AgentEvent[] = [];
  const other = Session.create(config.sessionDir, "auto-off");
  other.append({ role: "user", content: [{ type: "text", text: "lavoro vecchio ".repeat(600) }] });
  other.append({ role: "assistant", content: [{ type: "text", text: "risposta vecchia ".repeat(600) }] });
  await runTurn({
    provider, tools: new ToolRegistry(), session: other, env, confirm: async () => true,
    config: { ...config, system: "Base", contextWindow: 8_000,
      compaction: { ...config.compaction, enabled: false, keepRecentTokens: 1, perRoom: false } },
  }, "continua", (event) => off.push(event), new AbortController().signal);
  assert.equal(off.some((event) => event.type === "compacted"), false);
  const offLedger = off.find((event): event is Extract<AgentEvent, { type: "context_window" }> => event.type === "context_window")?.ledger;
  assert.equal(offLedger?.autoCompactAt, null);
});
