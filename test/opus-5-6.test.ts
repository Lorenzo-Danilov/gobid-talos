import { test } from "node:test";
import assert from "node:assert/strict";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { AnthropicProvider } from "../src/providers/anthropic.js";
import { ANTHROPIC_MODELS } from "../src/providers/catalog.js";
import { advisorAccepted } from "../src/providers/advisor.js";
import { modelEfforts } from "../src/providers/model-effort.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { THINKING_BINDING_BETA, enforcesHistoryBinding, withHistoryBinding } from "../src/providers/thinking-binding.js";
import { contextWindowFor } from "../src/core/compaction.js";
import { maxOutputFor } from "../src/core/model-limits.js";
import { runSelfImprove } from "../src/gobidgroup/self-improve.js";
import type { Harness } from "../src/core/bootstrap.js";

const SSE = [
  'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":1,"output_tokens":0}}}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
  'event: message_stop\ndata: {"type":"message_stop"}\n\n',
].join("");

interface Sent { readonly body: Record<string, unknown>; readonly betas: readonly string[] }

function captureRequests(t: import("node:test").TestContext): Sent[] {
  const sent: Sent[] = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push({ body: JSON.parse(String(init.body)) as Record<string, unknown>,
      betas: String((init.headers as Record<string, string>)["anthropic-beta"] ?? "").split(",") });
    return new Response(SSE, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  return sent;
}

const request = (model: string, effort?: "high") => ({
  model, system: "", messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "ciao" }] }],
  tools: [], maxTokens: 0, signal: new AbortController().signal, ...(effort ? { effort } : {}),
});

const DROP = { prefix_mismatch_behavior: "drop_block" };

test("Opus 5.6: catalogo, finestra, output, effort e advisor", () => {
  assert.ok(ANTHROPIC_MODELS.includes("claude-opus-5-6"));
  assert.equal(ANTHROPIC_MODELS[0], "claude-opus-5-5");
  assert.equal(contextWindowFor("anthropic/claude-opus-5-6"), 1_000_000);
  assert.equal(maxOutputFor("anthropic/claude-opus-5-6"), 128_000);
  assert.deepEqual(modelEfforts("anthropic/claude-opus-5-6", undefined), ["", "low", "medium", "high", "xhigh", "max"]);
  assert.ok(advisorAccepted("claude-opus-5-6", "claude-opus-5-5"));
});

test("l'alias opus sceglie Opus 5.6", () => {
  const registry = new ProviderRegistry();
  registry.register(new AnthropicProvider("k"));
  assert.equal(registry.resolve("opus")?.modelId, "claude-opus-5-6");
});

for (const [name, provider] of [
  ["API key", () => new AnthropicProvider("k")],
  ["claude-code", () => new AnthropicOAuthProvider({ accessToken: "t", refreshToken: "", expiresAt: 0 }, {})],
] as const) {
  test(`${name}: Opus 5.6 a effort high scarta il ragionamento se la cronologia cambia`, async (t) => {
    const sent = captureRequests(t);
    await provider().complete(request("claude-opus-5-6", "high"));
    assert.deepEqual(sent[0]!.body["output_config"], { effort: "high" });
    assert.deepEqual(sent[0]!.body["thinking"], { type: "adaptive", display: "summarized", block_binding: DROP });
    assert.equal(sent[0]!.body["max_tokens"], 128_000);
    assert.ok(sent[0]!.betas.includes(THINKING_BINDING_BETA));
  });

  test(`${name}: senza effort il controllo resta attivo, sugli altri modelli non cambia nulla`, async (t) => {
    const sent = captureRequests(t);
    await provider().complete(request("claude-opus-5-6"));
    await provider().complete(request("claude-opus-5-5"));
    assert.deepEqual(sent[0]!.body["thinking"], { type: "adaptive", block_binding: DROP });
    assert.equal("thinking" in sent[1]!.body, false);
    assert.ok(!sent[1]!.betas.includes(THINKING_BINDING_BETA));
  });
}

test("il controllo riguarda solo i modelli che rifiutano una cronologia modificata", () => {
  for (const model of ["claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2", "claude-mythos-5-2", "claude-opus-5-6[1m]"]) assert.ok(enforcesHistoryBinding(model), model);
  for (const model of ["claude-opus-5-5", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-4-6", "claude-haiku-5-5"]) assert.ok(!enforcesHistoryBinding(model), model);
  const body = { model: "claude-opus-5-6" };
  withHistoryBinding(body, "claude-opus-5-6");
  assert.deepEqual(body, { model: "claude-opus-5-6" });
});

test("l'auto-miglioramento usa l'effort della sessione", async (t) => {
  const sent = captureRequests(t);
  const providers = new ProviderRegistry();
  providers.register(new AnthropicProvider("k"));
  const harness = (effort: string) => ({ providers, session: { id: "s" }, config: { model: "anthropic/claude-opus-5-6", maxTokens: 0, effort } }) as unknown as Harness;
  const input = { vision: "stato ideale", evidence: "fatto", signal: new AbortController().signal };
  await runSelfImprove({ ...input, harness: harness("high") });
  await runSelfImprove({ ...input, harness: harness("") });
  assert.deepEqual(sent[0]!.body["output_config"], { effort: "high" });
  assert.equal("output_config" in sent[1]!.body, false);
});
