import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateMessagesTokens } from "../src/core/compaction.js";
import type { CompletionRequest, Message, ModelTurn } from "../src/core/types.js";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";

type Sent = Record<string, unknown>;
const user = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const reply = (turn: ModelTurn): Message => ({ role: "assistant", nativeContent: turn.nativeContent,
  content: [...(turn.text ? [{ type: "text" as const, text: turn.text }] : []), ...turn.toolCalls] });
const request = (model: string, messages: readonly Message[]): CompletionRequest => ({ model, system: "s", maxTokens: 64, messages,
  signal: new AbortController().signal, tools: [{ name: "beni", description: "Legge", inputSchema: { type: "object", properties: {} } }] });
const stream = (...deltas: Sent[]) => new Response(deltas.map(delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join("")
  + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
const call = { tool_calls: [{ index: 0, id: "c1", function: { name: "beni", arguments: "{}" } }] };

async function served(respond: (messages: Sent[], attempt: number) => Response, run: (provider: (host?: string) => OpenAICompatProvider, sent: Sent[][]) => Promise<void>) {
  const original = globalThis.fetch, sent: Sent[][] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const messages = (JSON.parse(String(init?.body)) as { messages: Sent[] }).messages;
    sent.push(messages);
    return respond(messages, sent.length);
  }) as typeof fetch;
  try { await run((host = "uno.example") => new OpenAICompatProvider("custom-x", "X", `https://${host}/v1`, "k"), sent); }
  finally { globalThis.fetch = original; }
}
const assistant = (messages: Sent[] | undefined) => messages?.find(message => message["role"] === "assistant");

test("reasoning returns to the same model on the same provider, with the field it came from", async () => {
  for (const field of ["reasoning_content", "reasoning"]) await served(() => stream({ [field]: "penso " }, { [field]: "bene" }, call), async (provider, sent) => {
    const first = await provider().complete(request("m-" + field, [user("ciao")]));
    const history = [user("ciao"), reply(first), user("ancora")];
    await provider().complete(request("m-" + field, history));
    assert.equal(assistant(sent[1])?.[field], "penso bene");
    await provider().complete(request("altro", history));
    await provider("due.example").complete(request("m-" + field, history));
    for (const messages of sent.slice(2)) assert.equal(assistant(messages)?.[field], undefined);
    assert.ok(estimateMessagesTokens([reply(first)]) > estimateMessagesTokens([{ ...reply(first), nativeContent: undefined }]));
  });
});

test("structured reasoning blocks are joined and returned with their signature", async () => {
  await served(() => stream({ reasoning: "a", reasoning_details: [{ type: "reasoning.text", index: 0, text: "a", signature: null }] },
    { reasoning: "b", reasoning_details: [{ type: "reasoning.text", index: 0, text: "b", signature: "firma" }] },
    { reasoning_details: [{ type: "reasoning.encrypted", index: 1, data: "xyz" }] }, call), async (provider, sent) => {
    const first = await provider().complete(request("dettagli", [user("ciao")]));
    await provider().complete(request("dettagli", [user("ciao"), reply(first)]));
    assert.deepEqual(assistant(sent[1])?.["reasoning_details"], [{ type: "reasoning.text", index: 0, text: "ab", signature: "firma" }, { type: "reasoning.encrypted", index: 1, data: "xyz" }]);
    assert.equal(assistant(sent[1])?.["reasoning"], undefined);
  });
});

test("a provider that refuses the field is retried without it and remembered", async () => {
  await served(messages => assistant(messages)?.["reasoning_content"] === undefined ? stream({ reasoning_content: "x" }, call)
    : new Response('{"error":{"message":"property reasoning_content is unsupported"}}', { status: 400 }), async (provider, sent) => {
    const first = await provider().complete(request("rifiuta", [user("ciao")]));
    const history = [user("ciao"), reply(first)];
    assert.equal((await provider().complete(request("rifiuta", history))).stopReason, "tool_use");
    await provider().complete(request("rifiuta", history));
    assert.equal(sent.length, 4);
  });
});

test("a provider that requires the field gets it also for messages written by another model", async () => {
  await served(messages => messages.filter(message => message["role"] === "assistant").every(message => typeof message["reasoning_content"] === "string") ? stream({ content: "ok" })
    : new Response('{"error":{"message":"The reasoning_content in the thinking mode must be passed back to the API."}}', { status: 400 }), async (provider, sent) => {
    const history: Message[] = [user("ciao"), { role: "assistant", content: [{ type: "text", text: "da un altro modello" }] }, user("ancora")];
    assert.equal((await provider().complete(request("esige", history))).text, "ok");
    assert.equal(assistant(sent[1])?.["reasoning_content"], "");
  });
});

test("an unrelated error about effort is not retried", async () => {
  await served(() => new Response('{"error":{"message":"reasoning_effort is not supported"}}', { status: 400 }), async (provider, sent) => {
    const turn = await provider().complete(request("effort", [user("a"), { role: "assistant", content: [{ type: "text", text: "b" }] }, user("c")]));
    assert.equal(turn.stopReason, "error"); assert.equal(sent.length, 1);
  });
});

test("a refusal that never names reasoning is retried once and remembered only when that works", async () => {
  const strict = new Response('{"error":{"message":"extra inputs are not permitted"}}', { status: 422 });
  await served(messages => assistant(messages)?.["reasoning"] === undefined ? stream({ reasoning: "x" }, call) : strict.clone(), async (provider, sent) => {
    const history = [user("ciao"), reply(await provider().complete(request("severo", [user("ciao")])))];
    assert.equal((await provider().complete(request("severo", history))).stopReason, "tool_use");
    assert.equal(sent.length, 3);
  });
  await served((_messages, attempt) => attempt === 1 ? stream({ reasoning: "x" }, call) : new Response("altro problema", { status: 400 }), async (provider, sent) => {
    const history = [user("ciao"), reply(await provider().complete(request("guasto", [user("ciao")])))];
    assert.equal((await provider().complete(request("guasto", history))).stopReason, "error");
    await provider().complete(request("guasto", history));
    assert.equal(sent.length, 5); assert.equal(assistant(sent[3])?.["reasoning"], "x");
  });
});
