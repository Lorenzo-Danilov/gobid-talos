import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { AnthropicProvider } from "../src/providers/anthropic.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { CompletionRequest, Message, ModelTurn } from "../src/core/types.js";

interface Sent { readonly body: Record<string, unknown> & { messages: { role: string }[]; thread?: { type: string; previous_message_id?: string } }; readonly betas: string }

const sse = (id: string, text: string): string => [
  { type: "message_start", message: { id, usage: { input_tokens: 1, output_tokens: 0 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
].map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join("");

const events = (items: readonly { readonly type: string }[]): string => items.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join("");
const toolCall = (id: string): string => events([
  { type: "message_start", message: { id, usage: { input_tokens: 1, output_tokens: 0 } } },
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "firma" } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_1", name: "saluta", input: {} } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{}" } },
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
] as readonly { readonly type: string }[]);

function server(t: TestContext, errors: Readonly<Record<number, string>> = {}, enabled = "1", kind: (index: number) => "text" | "tool" = () => "text"): Sent[] {
  const sent: Sent[] = [], original = globalThis.fetch, before = process.env["TALOS_ANTHROPIC_THREADS"];
  process.env["TALOS_ANTHROPIC_THREADS"] = enabled;
  t.after(() => { globalThis.fetch = original; if (before === undefined) delete process.env["TALOS_ANTHROPIC_THREADS"]; else process.env["TALOS_ANTHROPIC_THREADS"] = before; });
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push({ body: JSON.parse(String(init.body)), betas: String((init.headers as Record<string, string>)["anthropic-beta"] ?? "") });
    const code = errors[sent.length];
    return code ? new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "no", details: { error_code: code } } }), { status: code === "thread_not_found" ? 404 : 400 })
      : new Response(kind(sent.length) === "tool" ? toolCall("msg_" + sent.length) : sse("msg_" + sent.length, "risposta " + sent.length), { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as unknown as typeof fetch;
  return sent;
}

const user = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const reply = (turn: ModelTurn): Message => ({ role: "assistant", content: [{ type: "text", text: turn.text }], ...(turn.nativeContent ? { nativeContent: turn.nativeContent } : {}) });
const request = (messages: readonly Message[], over: Partial<CompletionRequest> = {}): CompletionRequest => ({ system: "sei Talos", messages, tools: [], model: "claude-opus-5-6", maxTokens: 1000, signal: new AbortController().signal, ...over });

async function talk(provider: AnthropicProvider, turns: number): Promise<Message[]> {
  let messages: Message[] = [];
  for (let index = 0; index < turns; index += 1) {
    messages = [...messages, user("domanda " + index)];
    const turn = await provider.complete(request(messages));
    assert.equal(turn.stopReason, "end", turn.text);
    messages = [...messages, reply(turn)];
  }
  return messages;
}

test("nel ciclo dell'agente il giro dopo uno strumento continua il thread, contesto del turno compreso", async t => {
  const sent = server(t, {}, "1", index => index === 1 ? "tool" : "text"), root = mkdtempSync(join(tmpdir(), "talos-thread-"));
  const env = { HOME: root, TALOS_CONFIG_DIR: root, TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv, config = { ...buildConfig({ cwd: root, env }), model: "claude-opus-5-6", turnSystem: "[STATO]\nprova" };
  const tools = new ToolRegistry();
  tools.register({ name: "saluta", description: "saluta", schema: { type: "object", properties: {} }, handler: async () => "ciao" });
  const deps = { provider: new AnthropicProvider("k"), tools, session: Session.create(config.sessionDir, "thread"), config, env, confirm: async () => true };
  await runTurn(deps, "saluta", () => {}, new AbortController().signal);
  await runTurn(deps, "ancora", () => {}, new AbortController().signal);
  const shape = sent.map(item => [item.body.thread?.type, item.body.messages.length]);
  assert.deepEqual(shape.slice(0, 2), [["create", 1], ["continue", 1]], JSON.stringify(shape));
  assert.match(JSON.stringify(sent[0]!.body.messages), /TALOS_TURN_CONTEXT/);
  assert.match(JSON.stringify(sent[1]!.body.messages), /tool_result/);
  assert.deepEqual(shape.slice(2), [["continue", 1]]);
});

test("spenti di serie: nessun campo thread", async t => {
  const sent = server(t, {}, "");
  await talk(new AnthropicProvider("k"), 2);
  assert.ok(sent.every(item => item.body.thread === undefined && !item.betas.includes("message-threads")));
});

test("dal secondo turno partono solo i messaggi nuovi, senza system e tools", async t => {
  const sent = server(t);
  await talk(new AnthropicProvider("k"), 3);
  assert.deepEqual(sent.map(item => item.body.thread), [{ type: "create" }, { type: "continue", previous_message_id: "msg_1" }, { type: "continue", previous_message_id: "msg_2" }]);
  assert.deepEqual(sent.map(item => item.body.messages.length), [1, 1, 1]);
  assert.ok("system" in sent[0]!.body && !("system" in sent[1]!.body) && !("tools" in sent[1]!.body));
  assert.ok(sent.every(item => item.betas.includes("message-threads-2026-08-12") && !JSON.stringify(item.body.messages).includes("cache_control")));
  assert.deepEqual(sent[1]!.body["cache_control"], sent[0]!.body["cache_control"]);
});

test("se cambiano istruzioni o cronologia riparte dalla conversazione intera", async t => {
  const sent = server(t), provider = new AnthropicProvider("k"), history = await talk(provider, 1);
  await provider.complete(request([...history, user("altra")], { system: "nuove istruzioni" }));
  await provider.complete(request([user("riscritta"), history[1]!, user("altra")]));
  assert.deepEqual(sent.slice(1).map(item => [item.body.thread?.type, item.body.messages.length]), [["create", 3], ["create", 3]]);
});

test("un thread scaduto viene ripetuto per intero, poi continua", async t => {
  const sent = server(t, { 2: "thread_not_found" });
  await talk(new AnthropicProvider("k"), 3);
  assert.deepEqual(sent.map(item => item.body.thread?.type), ["create", "continue", "create", "continue"]);
  assert.equal(sent[2]!.body.messages.length, 3);
});

test("se l'API non accetta i thread si continua senza", async t => {
  const sent = server(t, { 1: "thread_unsupported_request" });
  await talk(new AnthropicProvider("k"), 2);
  assert.deepEqual(sent.map(item => item.body.thread?.type), ["create", undefined, undefined]);
  assert.equal(sent[2]!.body.messages.length, 3);
});

test("un servizio compatibile con indirizzo proprio non riceve thread", async t => {
  const sent = server(t);
  await talk(new AnthropicProvider("k", "https://example.test"), 2);
  assert.ok(sent.every(item => item.body.thread === undefined));
});
