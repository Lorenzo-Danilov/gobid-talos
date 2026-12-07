import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { autoCompactThreshold, contextPolicy, parseTokenCount, workingContextLimits } from "../src/core/context-policy.js";
import { planCompactionMove } from "../src/core/compaction.js";
import { buildConfig } from "../src/core/config.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { wants1m } from "../src/providers/anthropic.js";
import { contextSettingsSummary, parseAutoCompactArg, parseWindowArg, shortTokens } from "../src/tui/context-commands.js";

test("parseTokenCount: k, m, separatori e valori non validi", () => {
  assert.equal(parseTokenCount("300k"), 300_000);
  assert.equal(parseTokenCount("1m"), 1_000_000);
  assert.equal(parseTokenCount("1.5M"), 1_500_000);
  assert.equal(parseTokenCount("800_000"), 800_000);
  assert.equal(parseTokenCount("200000"), 200_000);
  assert.equal(parseTokenCount(500_000), 500_000);
  assert.equal(parseTokenCount("abc"), undefined);
  assert.equal(parseTokenCount("-5"), undefined);
  assert.equal(parseTokenCount("0"), undefined);
});

test("soglia in token: autocompact e checkpoint partono al valore scelto", () => {
  const policy = contextPolicy({});
  const limits = workingContextLimits(policy, 1_000_000, 16_384, 0, 1_000_000, 300_000);
  assert.equal(limits.active, 983_616);
  assert.equal(limits.checkpoint, 300_000);
  assert.equal(autoCompactThreshold(policy, limits), 300_000);
  const frac = autoCompactThreshold(policy, limits) / limits.active;
  const move = (tokens: number) => planCompactionMove({ enabled: true, tokens, contextWindow: limits.active,
    reserveTokens: 0, inFlight: false, speculativeFraction: frac });
  assert.equal(move(299_000), "none");
  assert.equal(move(301_000), "speculative");
});

test("soglia in token oltre la finestra utile: ridotta al massimo", () => {
  const policy = contextPolicy({});
  const limits = workingContextLimits(policy, 200_000, 16_384, 0, 200_000, 900_000);
  assert.equal(limits.checkpoint, limits.active);
  assert.equal(autoCompactThreshold(policy, limits), limits.active);
});

test("senza soglia in token restano le percentuali storiche", () => {
  const policy = contextPolicy({});
  const limits = workingContextLimits(policy, 200_000, 16_384);
  assert.equal(limits.target, undefined);
  assert.equal(limits.checkpoint, limits.active * 0.9);
  assert.equal(autoCompactThreshold(policy, limits), limits.active * 0.92);
});

test("config: autoCompactTokens e contextWindow da file e da env", () => {
  const home = mkdtempSync(join(tmpdir(), "talos-ctxcmd-"));
  const cwd = mkdtempSync(join(tmpdir(), "talos-ctxcmd-cwd-"));
  const env = { TALOS_HOME: home, TALOS_CONFIG_DIR: home, HOME: home } as NodeJS.ProcessEnv;
  writeFileSync(join(home, "config.json"), JSON.stringify({ contextWindow: "1m", compaction: { autoCompactTokens: "400k" } }));
  const fromFile = buildConfig({ cwd, env });
  assert.equal(fromFile.contextWindow, 1_000_000);
  assert.equal(fromFile.compaction.autoCompactTokens, 400_000);
  const fromEnv = buildConfig({ cwd, env: { ...env, TALOS_AUTOCOMPACT_TOKENS: "auto", TALOS_CONTEXT_WINDOW: "500k" } });
  assert.equal(fromEnv.compaction.autoCompactTokens, 0);
  assert.equal(fromEnv.contextWindow, 500_000);
});

test("settings: salva e rimuove autoCompactTokens e contextWindow", () => {
  const home = mkdtempSync(join(tmpdir(), "talos-ctxset-"));
  const env = { TALOS_HOME: home, TALOS_CONFIG_DIR: home, HOME: home } as NodeJS.ProcessEnv;
  writeFileSync(join(home, "config.json"), JSON.stringify({ compaction: { enabled: false, keepRecentTokens: 1234 } }));
  assert.equal(saveGlobalSettings(env, { autoCompactTokens: 300_000, autoCompact: true, contextWindow: 1_000_000 }), true);
  let saved = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
  assert.deepEqual(saved.compaction, { enabled: true, keepRecentTokens: 1234, autoCompactTokens: 300_000 });
  assert.equal(saved.contextWindow, 1_000_000);
  saveGlobalSettings(env, { autoCompactTokens: 0, contextWindow: 0 });
  saved = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
  assert.equal(saved.compaction.autoCompactTokens, undefined);
  assert.equal(saved.contextWindow, undefined);
  assert.equal(saved.compaction.keepRecentTokens, 1234);
});

test("wants1m: la finestra della richiesta decide la beta 1M", () => {
  assert.equal(wants1m("claude-haiku-4-5", {}, 1_000_000), true);
  assert.equal(wants1m("claude-sonnet-4-5", {}, 200_000), false);
  assert.equal(wants1m("claude-haiku-4-5", {}), false);
  assert.equal(wants1m("claude-haiku-4-5", { TALOS_CONTEXT_1M: "off" }, 1_000_000), false);
});

test("comandi: argomenti di /window e /autocompact", () => {
  assert.deepEqual(parseWindowArg(""), { kind: "show" });
  assert.deepEqual(parseWindowArg("1m"), { kind: "set", tokens: 1_000_000 });
  assert.deepEqual(parseWindowArg("auto"), { kind: "set", tokens: 0 });
  assert.deepEqual(parseWindowArg("ciao"), { kind: "invalid" });
  assert.deepEqual(parseWindowArg("50"), { kind: "invalid" });
  assert.deepEqual(parseAutoCompactArg("300k"), { kind: "tokens", tokens: 300_000 });
  assert.deepEqual(parseAutoCompactArg("auto"), { kind: "tokens", tokens: 0 });
  assert.deepEqual(parseAutoCompactArg("off"), { kind: "enabled", enabled: false });
  assert.deepEqual(parseAutoCompactArg("on"), { kind: "enabled", enabled: true });
  assert.deepEqual(parseAutoCompactArg("x"), { kind: "invalid" });
  assert.equal(shortTokens(1_000_000), "1M");
  assert.equal(shortTokens(300_000), "300k");
});

test("riepilogo: finestra 1M con soglia a 800k", () => {
  const compaction = { enabled: true, reserveTokens: 16_384, keepRecentTokens: 20_000, perRoom: true, roomFanout: 8, autoCompactTokens: 800_000 };
  const s = contextSettingsSummary({ model: "claude-sonnet-4-5", maxTokens: 0, contextWindow: 1_000_000, compaction }, {});
  assert.equal(s.window, 1_000_000);
  assert.equal(s.autoCompactAt, 800_000);
  assert.equal(s.checkpointAt, 800_000);
  assert.equal(s.clamped, false);
  const off = contextSettingsSummary({ model: "claude-sonnet-4-5", maxTokens: 0, contextWindow: 0, compaction: { ...compaction, enabled: false } }, {});
  assert.equal(off.autoCompactAt, null);
});
