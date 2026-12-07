import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenAIOAuthProvider } from "../src/providers/openai-oauth.js";
import { responsesReasoningEffort } from "../src/providers/effort.js";
import { contextWindowFor } from "../src/core/compaction.js";
import { ImageRegistry } from "../src/tui/image-attachments.js";
import { beginActiveTurnInbox, deliverToActiveTurn, endActiveTurnInbox } from "../src/tui/repl.js";

test("ChatGPT OAuth: Astra riceve il reasoning scelto tramite Responses", async () => {
  const original = globalThis.fetch;
  const requests: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response('data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":12,"output_tokens":3}}}\n\n', {
      headers: { "content-type": "text/event-stream" },
    });
  }) as typeof fetch;
  try {
    const provider = new OpenAIOAuthProvider({ accessToken: "test", refreshToken: "", expiresAt: 0 }, {});
    for (const effort of ["medium", "max", "", "xhigh"] as const) {
      const result = await provider.complete({
        model: "gpt-6-astra", effort, system: "test", messages: [], tools: [],
        maxTokens: 64, signal: new AbortController().signal,
      });
      assert.equal(result.stopReason, "end");
    }
    assert.deepEqual(requests[0]?.reasoning, { effort: "medium" });
    assert.deepEqual(requests[1]?.reasoning, { effort: "max" });
    assert.equal("reasoning" in requests[2]!, false);
    assert.deepEqual(requests[3]?.reasoning, { effort: "xhigh" });
    assert.ok(provider.models.includes("gpt-6-astra"));
    assert.equal(contextWindowFor("chatgpt/gpt-6-astra"), 1_050_000);
    assert.equal(responsesReasoningEffort("gpt-5-codex", "max", {}), "high");
  } finally {
    globalThis.fetch = original;
  }
});

test("ChatGPT: immagine incollata e messaggio solo immagine raggiungono il payload HTTP", async () => {
  const original = globalThis.fetch;
  const bodies: Record<string, any>[] = [];
  globalThis.fetch = (async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response('data: {"type":"response.completed","response":{"status":"completed"}}\n\n');
  }) as typeof fetch;
  try {
    const registry = new ImageRegistry();
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const attachment = registry.addData(bytes, "image/png", "clipboard");
    const images = registry.imagePartsFor(attachment.ref);
    const provider = new OpenAIOAuthProvider({ accessToken: "test", refreshToken: "", expiresAt: 0 }, {});
    for (const content of [[{ type: "text" as const, text: `Riproduci ${attachment.ref}` }, ...images], images]) {
      await provider.complete({ model: "gpt-test", system: "test", messages: [{ role: "user", content }], tools: [], maxTokens: 64, signal: new AbortController().signal });
    }
    for (const body of bodies) {
      const parts = body.input.flatMap((item: any) => item.content ?? []);
      const image = parts.find((part: any) => part.type === "input_image");
      assert.equal(image?.image_url, `data:image/png;base64,${bytes.toString("base64")}`);
    }
    const inbox = beginActiveTurnInbox();
    assert.equal(deliverToActiveTurn(attachment.ref, [{ type: "text", text: attachment.ref }, ...images]), true);
    assert.equal(inbox.drain()[0]?.parts.filter(p => p.type === "image").length, 1);
  } finally { globalThis.fetch = original; endActiveTurnInbox(); }
});

test("ChatGPT: quote ricevute persistono anche quando l'abbonamento raggiunge il limite", async () => {
  const original = globalThis.fetch;
  const headers = { "x-codex-primary-used-percent": "100", "x-codex-primary-window-minutes": "300",
    "x-codex-primary-reset-at": "1790000000", "x-codex-secondary-used-percent": "25", "x-codex-secondary-window-minutes": "10080" };
  try {
    for (const status of [200, 429]) {
      globalThis.fetch = (async () => new Response(status === 200 ? 'data: {"type":"response.completed","response":{"status":"completed"}}\n\n' : "limit reached", { status, headers })) as typeof fetch;
      const provider = new OpenAIOAuthProvider({ accessToken: "test", refreshToken: "", expiresAt: 0 }, {});
      const result = await provider.complete({ model: "gpt-test", system: "test", messages: [], tools: [], maxTokens: 64, signal: new AbortController().signal });
      assert.equal(result.limits?.windows[0]?.utilization, 1);
      assert.equal(result.limits?.windows[0]?.resetAt, 1790000000000);
      assert.equal(result.limits?.windows[1]?.label, "Settimanale");
      assert.equal(result.stopReason, status === 200 ? "end" : "error");
    }
  } finally { globalThis.fetch = original; }
});
