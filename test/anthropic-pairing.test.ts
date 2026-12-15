import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeToolPairing, toAnthropicMessages } from "../src/providers/anthropic.js";
import type { CompletionRequest, Message } from "../src/core/types.js";

interface Block { type: string; id?: string; tool_use_id?: string; [k: string]: unknown }
interface Msg { role: string; content: Block[] }

test("normalizeToolPairing: assistant tool_use senza risultato -> sintetizza tool_result", () => {
  const input: Msg[] = [
    { role: "user", content: [{ type: "text", text: "ciao" }] },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "bash", input: {} }] },
  ];
  const out = normalizeToolPairing(input) as Msg[];
  assert.equal(out.length, 3);
  assert.equal(out[2]?.role, "user");
  assert.equal(out[2]?.content[0]?.type, "tool_result");
  assert.equal(out[2]?.content[0]?.tool_use_id, "t1");
  assert.equal(out[2]?.content[0]?.is_error, true);
});

test("normalizeToolPairing: 2 tool_use, 1 risultato -> completa il mancante", () => {
  const input: Msg[] = [
    {
      role: "assistant",
      content: [
        { type: "tool_use", id: "a", name: "bash", input: {} },
        { type: "tool_use", id: "b", name: "list_dir", input: {} },
      ],
    },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "b", content: "ok", is_error: false }] },
  ];
  const out = normalizeToolPairing(input) as Msg[];
  const ids = out[1]?.content.filter((c) => c.type === "tool_result").map((c) => c.tool_use_id);
  assert.deepEqual([...(ids ?? [])].sort(), ["a", "b"]);
});

test("normalizeToolPairing: tool_result orfano -> scartato", () => {
  const input: Msg[] = [
    { role: "user", content: [{ type: "tool_result", tool_use_id: "ghost", content: "x", is_error: false }] },
    { role: "assistant", content: [{ type: "text", text: "ok" }] },
  ];
  const out = normalizeToolPairing(input) as Msg[];
  assert.equal(out.length, 1);
  assert.equal(out[0]?.role, "assistant");
});

test("normalizeToolPairing: sequenza valida resta invariata", () => {
  const input: Msg[] = [
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "bash", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok", is_error: false }] },
  ];
  const out = normalizeToolPairing(input) as Msg[];
  assert.equal(out.length, 2);
  assert.equal(out[1]?.content.length, 1);
});

test("toApiMessages: turno interrotto in sessione non rompe l'API", () => {
  const messages: Message[] = [
    { role: "user", content: [{ type: "text", text: "trova X" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "toolu_1", name: "bash", input: { command: "grep X" } }] },
    { role: "user", content: [{ type: "text", text: "continua" }] },
  ];
  const req = { messages } as unknown as CompletionRequest;
  const out = toAnthropicMessages(req) as Msg[];
  const idx = out.findIndex((m) => m.role === "assistant" && m.content.some((c) => c.type === "tool_use"));
  const after = out[idx + 1];
  assert.equal(after?.role, "user");
  assert.ok(after?.content.some((c) => c.type === "tool_result" && c.tool_use_id === "toolu_1"));
});

test("toApiMessages: media del tool_result resta allegato allo stesso risultato", () => {
  const messages: Message[] = [
    { role: "assistant", content: [{ type: "tool_call", id: "screen-1", name: "computer_snapshot", input: {} }] },
    {
      role: "tool",
      content: [{
        type: "tool_result",
        callId: "screen-1",
        output: "desktop 800x600",
        isError: false,
        media: [{ type: "image", mime: "image/png", data: "cG5n" }],
      }],
    },
  ];
  const out = toAnthropicMessages({ messages } as unknown as CompletionRequest) as Msg[];
  const result = out[1]?.content[0];
  assert.equal(result?.type, "tool_result");
  assert.ok(Array.isArray(result?.content));
  assert.equal((result?.content as Block[])[1]?.type, "image");
});
