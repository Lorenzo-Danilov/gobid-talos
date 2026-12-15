import { test } from "node:test";
import assert from "node:assert/strict";
import { LoopDetector, LoopGuardProvider, escapeInvisible } from "../src/providers/degeneration.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";
import { AnthropicOAuthProvider } from "../src/providers/anthropic-oauth.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { CompletionRequest, ModelTurn, Provider, ToolContext } from "../src/core/types.js";

const LRM = "‎";
const request = (extra: Partial<CompletionRequest> = {}): CompletionRequest => ({
  model: "m", system: "s", messages: [], tools: [], maxTokens: 64, signal: new AbortController().signal, ...extra,
});

test("LoopDetector: 16 caratteri invisibili uguali di fila bastano, 15 o alternati no", () => {
  assert.equal(new LoopDetector().feed(`Uso${LRM.repeat(15)}`), null);
  assert.equal(new LoopDetector().feed(`a${LRM}${LRM}b${LRM}${LRM}${LRM}c`.repeat(50)), null, "marcatori sparsi nei testi bidirezionali");
  const found = new LoopDetector().feed(`## Uso\nnode src/cli.js total${LRM.repeat(16)}`);
  assert.match(String(found?.what), /U\+200E \(carattere invisibile\) ripetuto 16 volte di fila/);
  assert.equal(found?.before, "## Uso\nnode src/cli.js total", "si vede dove il modello si e' inceppato");
  assert.equal(found?.before.includes(LRM), false);
});

test("LoopDetector: un frammento visibile ripetuto senza fine si ferma, il codice normale no", () => {
  const code = Array.from({ length: 400 }, (_, i) => `const v${i} = compute(${i}, "${i * 7}");\n`).join("");
  assert.equal(new LoopDetector().feed(code), null);
  const detector = new LoopDetector();
  let found = null;
  for (let i = 0; i < 2000 && !found; i += 1) found = detector.feed("ripeti ");
  assert.match(String(found?.what), /frammento di 7 caratteri ripetuto senza fine/);
  assert.equal(escapeInvisible(`a${LRM}b`), "a\\u{200e}b");
});

function endlessProvider(pieces: (i: number) => string): Provider & { aborted: () => boolean } {
  let aborted = false;
  return {
    id: "qualunque", models: ["m"], aborted: () => aborted,
    complete: async (req: CompletionRequest): Promise<ModelTurn> => {
      req.onToolDelta?.({ id: "c1", name: "write_file", index: 0, delta: '{"path":"README.md","content":"# Uso\\n' });
      for (let i = 0; !req.signal.aborted; i += 1) {
        req.onToolDelta?.({ id: "c1", name: "write_file", index: 0, delta: pieces(i) });
        await new Promise(resolve => setImmediate(resolve));
      }
      aborted = true;
      throw new Error("aborted");
    },
  };
}

test("LoopGuardProvider: qualunque provider viene fermato al ciclo e la chiamata non si esegue", async () => {
  const inner = endlessProvider(() => LRM.repeat(4));
  const turn = await new LoopGuardProvider(inner).complete(request());
  assert.equal(inner.aborted(), true, "la richiesta e' stata annullata, non attesa fino al tetto");
  assert.equal(turn.stopReason, "tool_use");
  const call = turn.toolCalls[0]!;
  assert.equal(call.name, "write_file");
  assert.match(String(call.inputDegenerate), /U\+200E.*Prima del ciclo: .*# Uso/);
  assert.equal(String(call.inputDegenerate).includes(LRM), false);

  const tools = new ToolRegistry();
  let executed = 0;
  tools.register({ name: "write_file", description: "", schema: { type: "object" }, handler: async () => { executed += 1; return "ok"; } });
  const result = await createToolExecutor({ cwd: ".", signal: new AbortController().signal, confirm: async () => true, tools } as ToolContext)(call);
  assert.equal(executed, 0);
  assert.equal(result.isError, true);
  assert.match(result.output, /generazione interrotta.*non e' stata eseguita/);
});

test("LoopGuardProvider: senza cicli e' trasparente, anche per errori e annullamenti", async () => {
  const deltas: string[] = [];
  const ok: Provider = { id: "p", models: ["m"], supportsFastMode: true, complete: async req => {
    req.onDelta?.("ciao"); return { text: "ciao", toolCalls: [], stopReason: "end" };
  } };
  const guarded = new LoopGuardProvider(ok);
  assert.equal(guarded.supportsFastMode, true);
  assert.deepEqual(await guarded.complete(request({ onDelta: d => deltas.push(d) })), { text: "ciao", toolCalls: [], stopReason: "end" });
  assert.deepEqual(deltas, ["ciao"]);
  const failing: Provider = { id: "p", models: ["m"], complete: async () => { throw new Error("rete"); } };
  await assert.rejects(new LoopGuardProvider(failing).complete(request()), /rete/);
});

test("Il registro avvolge ogni provider registrato, anche quelli delle estensioni", () => {
  const registry = new ProviderRegistry();
  registry.register({ id: "estensione", models: ["m"], complete: async () => ({ text: "", toolCalls: [], stopReason: "end" }) });
  assert.ok(registry.get("estensione") instanceof LoopGuardProvider);
});

test("Abbonamento Claude: gli argomenti degli strumenti arrivano in streaming (e al controllo dei cicli)", async () => {
  const original = globalThis.fetch;
  const events = [
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "write_file", input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"path\":\"a.md\"," } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "\"content\":\"x\"}" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ];
  globalThis.fetch = (async () => new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } })) as typeof fetch;
  try {
    const provider = new AnthropicOAuthProvider({ accessToken: "fixture", refreshToken: "", expiresAt: Date.now() + 3_600_000 }, {});
    const deltas: string[] = [];
    const turn = await provider.complete(request({ model: "claude-haiku-5-5", onToolDelta: event => deltas.push(event.delta) }));
    assert.equal(deltas.join(""), "{\"path\":\"a.md\",\"content\":\"x\"}");
    assert.equal(turn.toolCalls[0]?.name, "write_file");
  } finally { globalThis.fetch = original; }
});

test("End-to-end: un provider vero con uno stream infinito viene fermato dal registro", async () => {
  const original = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const encoder = new TextEncoder();
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (init?.signal?.aborted) { controller.error(new Error("aborted")); return; }
        const event = sent++ === 0
          ? { choices: [{ delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "write_file", arguments: "{\"content\":\"" } }] } }] }
          : { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: LRM.repeat(4) } }] } }] };
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      },
      cancel() { cancelled = true; },
    });
    init?.signal?.addEventListener("abort", () => { cancelled = true; });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  try {
    const registry = new ProviderRegistry();
    registry.register(new OpenAICompatProvider("ollama", "Ollama", "http://localhost:11434/v1", "", ["m"]));
    const turn = await registry.get("ollama")!.complete(request());
    assert.equal(cancelled, true);
    assert.match(String(turn.toolCalls[0]?.inputDegenerate), /U\+200E/);
  } finally { globalThis.fetch = original; }
});
