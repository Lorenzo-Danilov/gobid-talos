import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultRegistry } from "../src/providers/registry.js";
import {
  saveManualApiKey,
  readOpenRouterCreds,
} from "../src/providers/openrouter-auth.js";
import type { CompletionRequest } from "../src/core/types.js";

const MODEL = "openrouter/z-ai/glm-5.2";
const MODEL_ID = "z-ai/glm-5.2";
const API_KEY = "sk-or-v1-integration-glm52";

function tmpEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const dir = mkdtempSync(join(tmpdir(), "or-int-"));
  return {
    TALOS_OPENROUTER_CREDS_FILE: join(dir, "openrouter.json"),
    ...extra,
  } as NodeJS.ProcessEnv;
}

function sseBody(text: string): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const frames = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 11, completion_tokens: 4 } })}\n\n`,
    "data: [DONE]\n\n",
  ];
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const f of frames) controller.enqueue(enc.encode(f));
      controller.close();
    },
  });
}

function stubFetch(text = "ciao da glm-5.2") {
  const original = globalThis.fetch;
  const captured: { url?: string; headers?: Record<string, string>; body?: any } = {};
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    captured.url = String(url);
    captured.headers = (init.headers ?? {}) as Record<string, string>;
    captured.body = init.body ? JSON.parse(String(init.body)) : undefined;
    return new Response(sseBody(text), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as unknown as typeof fetch;
  return {
    captured,
    restore() {
      globalThis.fetch = original;
    },
  };
}

function req(model: string): CompletionRequest {
  return {
    system: "sei conciso",
    messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }],
    tools: [],
    model,
    maxTokens: 64,
    signal: new AbortController().signal,
  };
}


test("integrazione: chiave salvata su disco e leggibile", async () => {
  const env = tmpEnv();
  const res = await saveManualApiKey(env, API_KEY, { validate: false });
  assert.equal(res.saved, true);
  assert.equal(readOpenRouterCreds(env)?.apiKey, API_KEY);
});

test("integrazione: con la chiave, il registro registra openrouter", async () => {
  const env = tmpEnv();
  await saveManualApiKey(env, API_KEY, { validate: false });
  const key = readOpenRouterCreds(env)?.apiKey as string;
  const reg = defaultRegistry(
    { ...env, TALOS_OPENROUTER_API_KEY: key } as NodeJS.ProcessEnv,
    { detectOAuth: false },
  );
  const or = reg.get("openrouter");
  assert.ok(or, "il provider openrouter deve essere registrato");
});

test("integrazione: openrouter/z-ai/glm-5.2 risolve sul provider giusto", async () => {
  const env = tmpEnv();
  await saveManualApiKey(env, API_KEY, { validate: false });
  const key = readOpenRouterCreds(env)?.apiKey as string;
  const reg = defaultRegistry(
    { ...env, TALOS_OPENROUTER_API_KEY: key } as NodeJS.ProcessEnv,
    { detectOAuth: false },
  );
  const resolved = reg.resolve(MODEL);
  assert.ok(resolved, "il modello deve risolvere (nessun errore di metodo di accesso)");
  assert.equal(resolved?.provider.id, "openrouter");
  assert.equal(resolved?.modelId, MODEL_ID);
});


test("integrazione: complete() su glm-5.2 riesce senza errori", async () => {
  const env = tmpEnv();
  await saveManualApiKey(env, API_KEY, { validate: false });
  const key = readOpenRouterCreds(env)?.apiKey as string;
  const reg = defaultRegistry(
    { ...env, TALOS_OPENROUTER_API_KEY: key } as NodeJS.ProcessEnv,
    { detectOAuth: false },
  );
  const resolved = reg.resolve(MODEL);
  assert.ok(resolved);

  const stub = stubFetch("risposta del modello");
  try {
    const turn = await resolved!.provider.complete({ ...req(resolved!.modelId) });

    assert.notEqual(turn.stopReason, "error", `inatteso stopReason=error: ${turn.text}`);
    assert.equal(turn.stopReason, "end");
    assert.equal(turn.text, "risposta del modello");
    assert.doesNotMatch(turn.text, /Errore provider|Errore di rete|metodo di accesso/i);
    assert.equal(turn.usage?.outputTokens, 4);
  } finally {
    stub.restore();
  }
});

test("integrazione: la richiesta API e' ben formata (endpoint, auth, modello)", async () => {
  const env = tmpEnv();
  await saveManualApiKey(env, API_KEY, { validate: false });
  const key = readOpenRouterCreds(env)?.apiKey as string;
  const reg = defaultRegistry(
    { ...env, TALOS_OPENROUTER_API_KEY: key } as NodeJS.ProcessEnv,
    { detectOAuth: false },
  );
  const resolved = reg.resolve(MODEL);
  assert.ok(resolved);

  const stub = stubFetch();
  try {
    await resolved!.provider.complete({ ...req(resolved!.modelId) });

    assert.equal(stub.captured.url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(stub.captured.headers?.["authorization"], `Bearer ${API_KEY}`);
    assert.equal(stub.captured.headers?.["http-referer"], "https://gobidgroup.dev");
    assert.equal(stub.captured.headers?.["x-title"], "GobidGroup Talos");
    assert.equal(stub.captured.body?.model, MODEL_ID);
    assert.equal(stub.captured.body?.stream, true);
  } finally {
    stub.restore();
  }
});

test("integrazione: endpoint solo testo ritenta senza screenshot e non interrompe il run", async () => {
  const env = tmpEnv();
  await saveManualApiKey(env, API_KEY, { validate: false });
  const key = readOpenRouterCreds(env)?.apiKey as string;
  const reg = defaultRegistry(
    { ...env, TALOS_OPENROUTER_API_KEY: key } as NodeJS.ProcessEnv,
    { detectOAuth: false },
  );
  const resolved = reg.resolve(MODEL);
  assert.ok(resolved);
  const original = globalThis.fetch;
  const bodies: any[] = [];
  const activity: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    if (bodies.length === 1) {
      return new Response(JSON.stringify({
        error: { message: "No endpoints found that support image input", code: 404 },
      }), { status: 404, headers: { "content-type": "application/json" } });
    }
    return new Response(sseBody("continuato senza visione"), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as unknown as typeof fetch;
  try {
    const request: CompletionRequest = {
      ...req(resolved!.modelId),
      messages: [{
        role: "assistant",
        content: [{ type: "tool_call", id: "call-snapshot", name: "computer_snapshot", input: {} }],
      }, {
        role: "tool",
        content: [{
          type: "tool_result",
          callId: "call-snapshot",
          output: JSON.stringify({ snapshotId: "snap-1", activeWindow: "Spotify" }),
          isError: false,
          media: [{ type: "image", mime: "image/png", data: "cG5n" }],
        }],
      }],
      onActivity: (label) => activity.push(label),
    };
    const turn = await resolved!.provider.complete(request);
    assert.equal(turn.stopReason, "end");
    assert.equal(turn.text, "continuato senza visione");
    assert.equal(bodies.length, 2);
    assert.match(JSON.stringify(bodies[0]), /image_url/);
    assert.doesNotMatch(JSON.stringify(bodies[1]), /image_url/);
    assert.match(JSON.stringify(bodies[1]), /computer_inspect/);
    assert.ok(activity.some((label) => /non supporta immagini/i.test(label)));
  } finally {
    globalThis.fetch = original;
  }
});

test("integrazione: credito esaurito ruota sulla chiave successiva e la mantiene", async () => {
  const first = "sk-or-v1-esaurita";
  const second = "sk-or-v1-riserva";
  const reg = defaultRegistry({
    TALOS_OPENROUTER_API_KEY: first,
    TALOS_OPENROUTER_API_KEYS: JSON.stringify([first, second]),
  } as NodeJS.ProcessEnv, { detectOAuth: false });
  const resolved = reg.resolve(MODEL);
  assert.ok(resolved);
  const original = globalThis.fetch;
  const seen: string[] = [];
  const activity: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const auth = String(((init.headers ?? {}) as Record<string, string>)["authorization"] || "");
    seen.push(auth);
    if (auth === `Bearer ${first}`) {
      return new Response("Insufficient credits", { status: 402 });
    }
    return new Response(sseBody("fallback riuscito"), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as unknown as typeof fetch;
  try {
    const turn = await resolved!.provider.complete({
      ...req(resolved!.modelId),
      onActivity: (label) => activity.push(label),
    });
    assert.equal(turn.stopReason, "end", JSON.stringify({ text: turn.text, seen, activity }));
    assert.equal(turn.text, "fallback riuscito");
    assert.deepEqual(seen, [`Bearer ${first}`, `Bearer ${second}`]);
    assert.ok(activity.some((label) => /fallback 2\/2/.test(label)));

    seen.length = 0;
    await resolved!.provider.complete({ ...req(resolved!.modelId) });
    assert.deepEqual(seen, [`Bearer ${second}`], "la chiave sana resta prioritaria nel run");
  } finally {
    globalThis.fetch = original;
  }
});

test("integrazione: senza chiave salvata, openrouter NON e' accessibile", () => {
  const reg = defaultRegistry(tmpEnv(), { detectOAuth: false });
  assert.equal(reg.get("openrouter"), undefined);
  assert.equal(reg.resolve(MODEL), null);
});
