import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RetryProvider,
  isQuotaError,
  isNetworkError,
  isOverloadError,
  isTransientError,
  quotaMessage,
  retryAfterMs,
  retryConfigFromEnv,
} from "../src/providers/retry.js";
import type { CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";

function req(signal: AbortSignal): CompletionRequest {
  return {
    model: "m",
    system: "",
    messages: [],
    tools: [],
    signal,
  } as unknown as CompletionRequest;
}

function scripted(id: string, results: readonly ModelTurn[]): Provider & { calls: number } {
  let i = 0;
  const p = {
    id,
    label: id,
    models: [] as readonly string[],
    calls: 0,
    async complete(): Promise<ModelTurn> {
      p.calls += 1;
      return results[Math.min(i++, results.length - 1)] as ModelTurn;
    },
  };
  return p;
}

const err = (text: string): ModelTurn => ({ text, toolCalls: [], stopReason: "error" });
const ok = (text: string): ModelTurn => ({ text, toolCalls: [], stopReason: "end" });

test("isQuotaError: riconosce limite abbonamento/credito dei 3 canali", () => {
  assert.equal(isQuotaError("Errore Claude Code OAuth (429): usage limit reached"), true);
  assert.equal(isQuotaError("Errore ChatGPT OAuth (429): insufficient_quota"), true);
  assert.equal(isQuotaError("Errore provider openrouter (402): Insufficient credits"), true);
  assert.equal(isQuotaError("Errore provider openrouter (403): not enough credits"), true);
  assert.equal(isQuotaError("Errore provider Anthropic (400): Your credit balance is too low"), true);
  assert.equal(isQuotaError("Errore provider openai (429): You exceeded your current quota"), true);
});

test("isQuotaError: NON scatta su rate-limit per-minuto o errori generici", () => {
  assert.equal(isQuotaError("Errore (429): rate limit, please slow down"), false);
  assert.equal(isQuotaError("Errore (503): overloaded"), false);
  assert.equal(isQuotaError("fetch failed"), false);
  assert.equal(isQuotaError("Errore (400): bad request"), false);
});

test("isNetworkError / isTransientError: classi distinte", () => {
  assert.equal(isNetworkError("fetch failed"), true);
  assert.equal(isNetworkError("ETIMEDOUT"), true);
  assert.equal(isNetworkError("socket hang up"), true);
  assert.equal(isNetworkError("Errore (503): overloaded"), false);
  assert.equal(isTransientError("Errore (429): x"), true);
  assert.equal(isTransientError("fetch failed"), true);
  assert.equal(isTransientError("Errore (400): bad"), false);
});

test("isOverloadError: riconosce saturazione Claude e provider compatibili", () => {
  assert.equal(isOverloadError('Anthropic API (529): {"type":"overloaded_error"}'), true);
  assert.equal(isOverloadError("HTTP 503: service unavailable, model at capacity"), true);
  assert.equal(isOverloadError('OpenRouter {"code":529,"message":"high demand"}'), true);
  assert.equal(isOverloadError("Errore (429): rate limit, please slow down"), false);
  assert.equal(isOverloadError("Errore (400): bad request"), false);
});

test("retryAfterMs: legge secondi e millisecondi indicati dal provider", () => {
  assert.equal(retryAfterMs("Please retry after 48s"), 48_000);
  assert.equal(retryAfterMs('{"retry_after_ms":1250}'), 1_250);
  assert.equal(retryAfterMs("nessuna indicazione"), undefined);
});

test("quotaMessage: testo per-provider azionabile", () => {
  assert.match(quotaMessage("claude-code", "x"), /Claude \(Pro\/Max\)/);
  assert.match(quotaMessage("chatgpt", "x"), /ChatGPT \(Plus\/Pro\)/);
  assert.match(quotaMessage("openrouter", "x"), /OpenRouter/);
  assert.match(quotaMessage("openrouter", "x"), /Limite raggiunto/);
});

test("RetryProvider: errore di rete -> ritenta fino a successo (max esteso)", async () => {
  const inner = scripted("openrouter", [err("fetch failed"), err("ETIMEDOUT"), ok("fatto")]);
  const rp = new RetryProvider(inner, {
    maxRetries: 1,
    baseDelayMs: 1,
    timeoutMs: 0,
    networkMaxRetries: 10,
    networkRetryDelayMs: 1,
  });
  const res = await rp.complete(req(new AbortController().signal));
  assert.equal(res.stopReason, "end");
  assert.equal(res.text, "fatto");
  assert.equal(inner.calls, 3);
});

test("RetryProvider: limite abbonamento -> NESSUN retry + messaggio chiaro", async () => {
  const inner = scripted("claude-code", [err("Errore Claude Code OAuth (429): usage limit reached")]);
  const rp = new RetryProvider(inner, {
    maxRetries: 5,
    baseDelayMs: 1,
    timeoutMs: 0,
    networkMaxRetries: 10,
    networkRetryDelayMs: 1,
  });
  const res = await rp.complete(req(new AbortController().signal));
  assert.equal(inner.calls, 1);
  assert.equal(res.stopReason, "error");
  assert.match(res.text, /Limite raggiunto/);
  assert.match(res.text, /Claude \(Pro\/Max\)/);
});

test("RetryProvider: modello sovraccarico -> retry dedicato con countdown e recupero", async () => {
  const inner = scripted("anthropic", [
    err("Errore provider (529): overloaded_error"),
    err("Errore provider (503): model at capacity"),
    ok("fatto"),
  ]);
  const activities: string[] = [];
  const request: CompletionRequest = {
    ...req(new AbortController().signal),
    onActivity: (label: string): void => { activities.push(label); },
  };
  const rp = new RetryProvider(inner, {
    maxRetries: 0,
    baseDelayMs: 1,
    timeoutMs: 0,
    overloadMaxAttempts: 4,
    overloadBaseDelayMs: 1,
    overloadMaxDelayMs: 1,
  });
  const res = await rp.complete(request);
  assert.equal(res.text, "fatto");
  assert.equal(inner.calls, 3);
  assert.ok(activities.some((label) => /Modello sovraccarico · nuovo tentativo \(2\/4\) · 1s/.test(label)));
  assert.equal(activities.at(-1), "Modello disponibile · riprendo il lavoro");
});

test("RetryProvider: sovraccarico persistente rispetta il tetto totale dei tentativi", async () => {
  const inner = scripted("openrouter", [err("HTTP 503: service unavailable, model at capacity")]);
  const rp = new RetryProvider(inner, {
    maxRetries: 0,
    baseDelayMs: 1,
    timeoutMs: 0,
    overloadMaxAttempts: 4,
    overloadBaseDelayMs: 1,
    overloadMaxDelayMs: 1,
  });
  const res = await rp.complete(req(new AbortController().signal));
  assert.equal(res.stopReason, "error");
  assert.equal(inner.calls, 4);
});

test("RetryProvider: con signal gia' abortito non chiama il provider", async () => {
  const inner = scripted("openrouter", [err("fetch failed"), ok("non dovrebbe arrivarci")]);
  const ac = new AbortController();
  ac.abort();
  const rp = new RetryProvider(inner, {
    maxRetries: 3,
    baseDelayMs: 1,
    timeoutMs: 0,
    networkMaxRetries: 10,
    networkRetryDelayMs: 1,
  });
  const res = await rp.complete(req(ac.signal));
  assert.equal(inner.calls, 0);
  assert.equal(res.stopReason, "error");
});

test("retryConfigFromEnv: legge i tetti di rete", () => {
  const cfg = retryConfigFromEnv({
    TALOS_PROVIDER_NETWORK_MAX_RETRIES: "7",
    TALOS_PROVIDER_NETWORK_RETRY_MS: "3000",
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(cfg.networkMaxRetries, 7);
  assert.equal(cfg.networkRetryDelayMs, 3000);
  const def = retryConfigFromEnv({} as unknown as NodeJS.ProcessEnv);
  assert.equal(def.networkMaxRetries, 10);
  assert.equal(def.networkRetryDelayMs, 2000);
  assert.equal(def.overloadMaxAttempts, 10);
  assert.equal(def.overloadBaseDelayMs, 3000);
  assert.equal(def.overloadMaxDelayMs, 60000);
});
