import { test } from "node:test";
import assert from "node:assert/strict";
import { PROVIDER_CATALOG } from "../src/providers/catalog.js";
import { RetryProvider, retryConfigFromEnv, isTransientError, withRetry } from "../src/providers/retry.js";
import { imageSupport, isImagePath, encodeImage } from "../src/tui/images.js";
import { renderMarkdown } from "../src/tui/markdown.js";
import { makeTheme } from "../src/tui/branding.js";
import { buildConfig } from "../src/core/config.js";
import type { ModelTurn, Provider } from "../src/core/types.js";

const theme = makeTheme(buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv }).ui);

test("catalog: include Claude 5, GPT-5.6, provider estesi e LM Studio locale", () => {
  const anthropic = PROVIDER_CATALOG.find((p) => p.id === "anthropic");
  assert.ok(anthropic?.models.includes("claude-fable-5"));
  assert.ok(anthropic?.models.includes("claude-opus-5"));
  assert.ok(anthropic?.models.includes("claude-sonnet-5"));
  const openai = PROVIDER_CATALOG.find((p) => p.id === "openai");
  assert.ok(openai?.models.includes("gpt-5.6-sol"));
  assert.ok(openai?.models.includes("gpt-5.6-terra"));
  assert.ok(openai?.models.includes("gpt-5.6-luna"));
  assert.ok(PROVIDER_CATALOG.some((p) => p.id === "minimax" && p.models.includes("MiniMax-M3")));
  assert.ok(PROVIDER_CATALOG.some((p) => p.id === "nvidia"));
  assert.ok(PROVIDER_CATALOG.some((p) => p.id === "antling"));
  const or = PROVIDER_CATALOG.find((p) => p.id === "openrouter");
  assert.ok(or?.models.includes("openrouter/fusion"));
  const lmstudio = PROVIDER_CATALOG.find((p) => p.id === "lmstudio");
  assert.equal(lmstudio?.envKey, "");
  assert.equal(lmstudio?.baseUrlEnv, "LMSTUDIO_HOST");
  assert.equal(lmstudio?.defaultBaseUrl, "http://127.0.0.1:1234/v1");
  assert.deepEqual(lmstudio?.models, []);
  const opensource = PROVIDER_CATALOG.find((p) => p.id === "opensource");
  assert.equal(opensource?.envKey, "");
  assert.equal(opensource?.optionalEndpoint, true);
  assert.equal(opensource?.defaultBaseUrl, "");
  assert.deepEqual(opensource?.models, []);
});

test("retry: isTransientError riconosce 429/5xx/rete", () => {
  assert.equal(isTransientError("Errore provider (503): overloaded"), true);
  assert.equal(isTransientError("Errore (429): rate limit"), true);
  assert.equal(isTransientError("fetch failed"), true);
  assert.equal(isTransientError("Errore (400): bad request"), false);
});

test("retry: RetryProvider ritenta sugli errori transitori e poi riesce", async () => {
  let calls = 0;
  const flaky: Provider = {
    id: "flaky", models: ["m"],
    async complete(): Promise<ModelTurn> {
      calls += 1;
      if (calls < 3) return { text: "Errore provider (503): overloaded", toolCalls: [], stopReason: "error" };
      return { text: "ok", toolCalls: [], stopReason: "end" };
    },
  };
  const p = new RetryProvider(flaky, {
    maxRetries: 3,
    baseDelayMs: 1,
    timeoutMs: 0,
    overloadMaxAttempts: 4,
    overloadBaseDelayMs: 1,
    overloadMaxDelayMs: 1,
  });
  const r = await p.complete({ system: "", messages: [], tools: [], model: "m", maxTokens: 10, signal: new AbortController().signal });
  assert.equal(r.stopReason, "end");
  assert.equal(calls, 3);
});

test("retry: withRetry mantiene la classificazione anche senza tentativi/timeout", () => {
  const base: Provider = { id: "x", models: [], async complete() { return { text: "", toolCalls: [], stopReason: "end" }; } };
  assert.notEqual(withRetry(base, { maxRetries: 0, baseDelayMs: 0, timeoutMs: 0 }), base);
  assert.notEqual(withRetry(base, { maxRetries: 2, baseDelayMs: 1, timeoutMs: 0 }), base);
});

test("retry: config da env", () => {
  const cfg = retryConfigFromEnv({ TALOS_PROVIDER_MAX_RETRIES: "5", TALOS_PROVIDER_TIMEOUT_MS: "1000" } as NodeJS.ProcessEnv);
  assert.equal(cfg.maxRetries, 5);
  assert.equal(cfg.timeoutMs, 1000);
});

test("images: detect kitty/iterm/none", () => {
  assert.equal(imageSupport({ TERM: "xterm-kitty" } as NodeJS.ProcessEnv), "kitty");
  assert.equal(imageSupport({ TERM_PROGRAM: "iTerm.app" } as NodeJS.ProcessEnv), "iterm");
  assert.equal(imageSupport({ TERM_PROGRAM: "WarpTerminal" } as NodeJS.ProcessEnv), "iterm");
  assert.equal(imageSupport({} as NodeJS.ProcessEnv), "none");
});

test("images: isImagePath + encode iterm", () => {
  assert.equal(isImagePath("foto.PNG"), true);
  assert.equal(isImagePath("nota.txt"), false);
  const seq = encodeImage(Buffer.from("abc"), "iterm");
  assert.match(seq, /\x1b]1337;File=inline=1/);
});

test("markdown: link immagine senza imageCtx mostra didascalia testuale", () => {
  const out = renderMarkdown("![grafico](out.png)", { width: 60, theme }).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
  assert.match(out, /\[immagine\] grafico/);
});

import { parseOsc11, backgroundModeFromRgb } from "../src/tui/term-bg.js";

test("term-bg: parseOsc11 light/dark da risposta OSC 11", () => {
  assert.equal(parseOsc11("\x1b]11;rgb:ffff/ffff/ffff\x07"), "light");
  assert.equal(parseOsc11("\x1b]11;rgb:0000/0000/0000\x07"), "dark");
  assert.equal(parseOsc11("nessuna risposta"), null);
});

test("term-bg: backgroundModeFromRgb usa la luminanza", () => {
  assert.equal(backgroundModeFromRgb("ff", "ff", "ff"), "light");
  assert.equal(backgroundModeFromRgb("10", "10", "10"), "dark");
});

import { openaiReasoningEffort, geminiReasoningEffort, openrouterReasoning, anthropicEffort, compatReasoningField } from "../src/providers/effort.js";

test("effort: openai map (max->high salvo override xhigh)", () => {
  assert.equal(openaiReasoningEffort("high", {} as NodeJS.ProcessEnv), "high");
  assert.equal(openaiReasoningEffort("max", {} as NodeJS.ProcessEnv), "high");
  assert.equal(openaiReasoningEffort("max", { TALOS_OPENAI_MAX_EFFORT: "xhigh" } as NodeJS.ProcessEnv), "xhigh");
  assert.equal(openaiReasoningEffort("", {} as NodeJS.ProcessEnv), null);
});

test("effort: gemini non ha max (->high); openrouter usa oggetto reasoning", () => {
  assert.equal(geminiReasoningEffort("max"), "high");
  assert.deepEqual(openrouterReasoning("low"), { effort: "low" });
  assert.equal(openrouterReasoning(""), null);
});

test("effort: anthropic invia output_config.effort + thinking adaptive (mai budget_tokens)", () => {
  const e = anthropicEffort("high");
  assert.deepEqual(e, { output_config: { effort: "high" }, thinking: { type: "adaptive", display: "summarized" } });
  assert.equal(anthropicEffort(""), null);
});

test("effort: compatReasoningField sceglie il campo giusto per baseUrl, null per i non supportati", () => {
  assert.deepEqual(compatReasoningField("https://api.openai.com/v1", "high", {} as NodeJS.ProcessEnv), { key: "reasoning_effort", value: "high" });
  assert.deepEqual(compatReasoningField("https://openrouter.ai/api/v1", "low", {} as NodeJS.ProcessEnv), { key: "reasoning", value: { effort: "low" } });
  assert.equal(compatReasoningField("https://api.groq.com/openai/v1", "high", {} as NodeJS.ProcessEnv), null);
  assert.equal(compatReasoningField("https://api.openai.com/v1", "", {} as NodeJS.ProcessEnv), null);
});

test("config: effort da env TALOS_EFFORT", () => {
  const cfg = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_EFFORT: "high" } as NodeJS.ProcessEnv });
  assert.equal(cfg.effort, "high");
});
