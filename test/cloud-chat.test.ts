import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signAwsRequest } from "../src/providers/aws-auth.js";
import { bedrockChat, bedrockChatModels, vertexGemini, vertexGeminiModels } from "../src/providers/cloud-chat.js";
import { GoogleTokenSource } from "../src/providers/google-auth.js";
import { AwsCredentialSource } from "../src/providers/aws-auth.js";
import { _resetModelsDevCache } from "../src/providers/models-dev.js";
import { defaultRegistry } from "../src/providers/registry.js";
import { providerRows } from "../src/tui/provider-menu.js";
import type { CompletionRequest } from "../src/core/types.js";

const request = (model: string, more: Partial<CompletionRequest> = {}): CompletionRequest => ({ model, system: "s", messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }], tools: [], maxTokens: 50, signal: new AbortController().signal, ...more }) as unknown as CompletionRequest;
const DONE = 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
interface Seen { readonly url: string; readonly headers: Record<string, string>; readonly body: Record<string, unknown>; readonly raw: string }

function network(t: TestContext, statuses: readonly number[] = [200]): Seen[] {
  const original = globalThis.fetch, seen: Seen[] = []; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: string, init: RequestInit) => { const raw = String(init.body); seen.push({ url, headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(raw), raw });
    const status = statuses[Math.min(seen.length, statuses.length) - 1]!; return new Response(status === 200 ? DONE : "no", { status }); }) as unknown as typeof fetch;
  return seen;
}

function catalogEnv(t: TestContext, data: unknown, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const root = mkdtempSync(join(tmpdir(), "cloud-chat-")); mkdirSync(join(root, "cache"));
  writeFileSync(join(root, "cache", "models.dev.json"), JSON.stringify({ fetchedAt: Date.now(), data }));
  t.after(() => { _resetModelsDevCache(); rmSync(root, { recursive: true, force: true }); }); _resetModelsDevCache();
  return { TALOS_CONFIG_DIR: root, HOME: root, ...more };
}
const model = (more: Record<string, unknown> = {}) => ({ tool_call: true, limit: { context: 1000, output: 100 }, ...more });

test("Gemini on Vertex uses the project address, the google/ name and a renewed token", async t => {
  const env = catalogEnv(t, { "google-vertex": { models: { "gemini-3.5-flash": model({ reasoning: true, reasoning_options: [{ type: "effort", values: ["low", "high"] }] }) } } }, { GOOGLE_VERTEX_PROJECT: "mio-progetto", GOOGLE_VERTEX_LOCATION: "europe-west1" });
  let tokens = 0; const source = new GoogleTokenSource(env, async () => `token-${++tokens}\n`), seen = network(t, [401, 200]);
  const call = { type: "tool_call", id: "1", name: "x", input: {}, thoughtSignature: "firma" }, history = [{ role: "assistant", content: [call] }, { role: "tool", content: [{ type: "tool_result", callId: "1", output: "y" }] }];
  const turn = await vertexGemini(env, "", [], source).complete(request("gemini-3.5-flash", { effort: "high", messages: history as unknown as CompletionRequest["messages"] }));
  assert.equal(turn.text, "ok");
  assert.equal(seen[0]!.url, "https://europe-west1-aiplatform.googleapis.com/v1/projects/mio-progetto/locations/europe-west1/endpoints/openapi/chat/completions");
  assert.deepEqual(seen.map(item => item.headers["authorization"]), ["Bearer token-1", "Bearer token-2"]);
  assert.deepEqual([seen[1]!.body["model"], seen[1]!.body["reasoning_effort"]], ["google/gemini-3.5-flash", "high"]);
  assert.match(seen[1]!.raw, /"thought_signature":"firma"/);
});

test("other Bedrock models are signed on the body really sent", async t => {
  const env = catalogEnv(t, {}, { AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "AKIDEXAMPLE", AWS_SECRET_ACCESS_KEY: "finta" }), seen = network(t);
  await bedrockChat(env, "", [], new AwsCredentialSource(env)).complete(request("openai.gpt-oss-120b-1:0", { effort: "high" }));
  const { url, headers, body, raw } = seen[0]!;
  assert.equal(url, "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/chat/completions");
  assert.deepEqual([body["max_completion_tokens"], "max_tokens" in body, "reasoning_effort" in body], [50, false, false]);
  const when = headers["x-amz-date"]!.replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/, "$1-$2-$3T$4:$5:$6Z");
  const again = signAwsRequest({ method: "POST", url, headers: { "content-type": "application/json" }, body: raw, region: "us-east-1", service: "bedrock" }, { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "finta" }, new Date(when));
  assert.equal(headers["authorization"], again["authorization"]);
  await bedrockChat({ ...env, AWS_BEARER_TOKEN_BEDROCK: "chiave-finta" }).complete(request("qwen.qwen3-32b-v1:0"));
  assert.equal(seen[1]!.headers["authorization"], "Bearer chiave-finta"); assert.equal(seen[1]!.body["max_tokens"], 50);
});

test("the lists keep only models that answer on that address", t => {
  const ids = ["us.openai.gpt-6-sol", "openai.gpt-6-sol", "global.openai.gpt-6-sol", "openai.gpt-oss-120b-1:0", "qwen.qwen3-32b-v1:0", "eu.anthropic.claude-opus-5-5", "amazon.nova-pro-v1:0", "meta.llama3-1-8b-instruct-v1:0"];
  const env = catalogEnv(t, { "amazon-bedrock": { models: Object.fromEntries(ids.map(id => [id, model()])) },
    "google-vertex": { models: Object.fromEntries(["gemini-3.5-flash", "gemini-3-pro-image", "claude-x", "openai/gpt-oss-120b-maas"].map(id => [id, model()])) } });
  assert.deepEqual(bedrockChatModels({ ...env, AWS_REGION: "eu-west-1" }), ["global.openai.gpt-6-sol", "openai.gpt-oss-120b-1:0", "qwen.qwen3-32b-v1:0"]);
  assert.deepEqual(vertexGeminiModels(env), ["gemini-3.5-flash"]);
});

test("they appear with the switches of Bedrock and Vertex and never ask for a model list", async t => {
  const base = { TALOS_NO_GLOBAL_CONFIG: "1", HOME: "/nonexistent" }, seen = network(t);
  const off = defaultRegistry(base, { detectOAuth: false }); assert.deepEqual([off.get("google-vertex"), off.get("amazon-bedrock-chat")], [undefined, undefined]);
  const env = { ...base, TALOS_VERTEX: "1", TALOS_BEDROCK: "1", AWS_REGION: "us-east-1" }, on = defaultRegistry(env, { detectOAuth: false });
  assert.equal(on.resolve("amazon-bedrock-chat/openai.gpt-oss-20b-1:0")?.modelId, "openai.gpt-oss-20b-1:0");
  assert.ok(providerRows(env, on, "x/y").some(row => row.id === "google-vertex" && row.configured));
  await on.get("google-vertex")!.listModels?.(new AbortController().signal, { force: true }); assert.equal(seen.length, 0);
  await assert.rejects(on.get("google-vertex")!.complete(request("gemini-3.5-flash")), /GOOGLE_VERTEX_PROJECT/);
});
