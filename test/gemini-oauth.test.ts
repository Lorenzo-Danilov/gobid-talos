import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GeminiOAuthProvider, GEMINI_SKIP_SIGNATURE, readGeminiCreds, toGeminiContents } from "../src/providers/gemini-oauth.js";
import { defaultRegistry } from "../src/providers/registry.js";
import type { Message } from "../src/core/types.js";

function home(t: { after: (fn: () => void) => void }, creds: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "talos-gemini-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".gemini"));
  writeFileSync(join(dir, ".gemini", "oauth_creds.json"), JSON.stringify(creds));
  return dir;
}

test("il login del Gemini CLI attiva il provider gemini-cli", (t) => {
  const dir = home(t, { access_token: "a", refresh_token: "r", expiry_date: 1 });
  const env = { GEMINI_CLI_HOME: dir, TALOS_NO_GLOBAL_CONFIG: "1" };
  assert.equal(readGeminiCreds(env)?.refreshToken, "r");
  assert.ok(defaultRegistry(env).get("gemini-cli"));
  assert.equal(defaultRegistry({ ...env, TALOS_DISABLE_GEMINI_OAUTH: "1" }).get("gemini-cli"), undefined);
});

test("cronologia: firme conservate, firma di salto sulla prima chiamata senza, risposte col nome della funzione", () => {
  const messages: Message[] = [
    { role: "user", content: [{ type: "text", text: "ciao" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "a", name: "read", input: { path: "x" } },
      { type: "tool_call", id: "b", name: "list", input: {} }] },
    { role: "tool", content: [{ type: "tool_result", callId: "a", output: "ok", isError: false },
      { type: "tool_result", callId: "b", output: "no", isError: true }] },
    { role: "assistant", content: [{ type: "tool_call", id: "c", name: "read", input: {}, thoughtSignature: "SIG" }] },
  ];
  const contents = toGeminiContents(messages);
  assert.deepEqual(contents.map((c) => c.role), ["user", "model", "user", "model"]);
  assert.equal(contents[1]!.parts[0]!["thoughtSignature"], GEMINI_SKIP_SIGNATURE);
  assert.equal(contents[1]!.parts[1]!["thoughtSignature"], undefined);
  assert.deepEqual(contents[2]!.parts[0], { functionResponse: { name: "read", response: { output: "ok" } } });
  assert.deepEqual(contents[2]!.parts[1], { functionResponse: { name: "list", response: { error: "no" } } });
  assert.equal(contents[3]!.parts[0]!["thoughtSignature"], "SIG");
});

test("token scaduto: rinnovo, progetto da loadCodeAssist, streaming con testo, pensiero e chiamate", async (t) => {
  const dir = home(t, { access_token: "old", refresh_token: "r", expiry_date: 1, scope: "x" });
  const calls: Array<{ url: string; auth?: string; body: string }> = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    calls.push({ url: String(url), auth: headers["authorization"], body: String(init.body) });
    if (String(url).includes("oauth2.googleapis.com")) return Response.json({ access_token: "new", expires_in: 3600 });
    if (String(url).endsWith(":loadCodeAssist")) return Response.json({ currentTier: { id: "free-tier" }, cloudaicompanionProject: "proj-1" });
    const sse = [
      { response: { candidates: [{ content: { role: "model", parts: [{ text: "penso", thought: true }] } }] } },
      { response: { candidates: [{ content: { role: "model", parts: [{ text: "Leggo." },
        { functionCall: { name: "read", args: { path: "a" } }, thoughtSignature: "SIG-X" }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 40, candidatesTokenCount: 5, thoughtsTokenCount: 3 } } },
    ].map((c) => `data: ${JSON.stringify(c)}\n\n`).join("");
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const env = { GEMINI_CLI_HOME: dir };
  const provider = new GeminiOAuthProvider(readGeminiCreds(env)!, env);
  const reasoning: string[] = [];
  const turn = await provider.complete({ model: "gemini-2.5-pro", system: "sei Talos", tools: [{ name: "read", description: "r",
    inputSchema: { type: "object", properties: { path: { type: "string" } } } }] as never,
    messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }], maxTokens: 1000,
    signal: new AbortController().signal, onReasoning: (r) => reasoning.push(r) });
  assert.equal(turn.text, "Leggo.");
  assert.deepEqual(reasoning, ["penso"]);
  assert.equal(turn.stopReason, "tool_use");
  assert.equal(turn.toolCalls[0]?.thoughtSignature, "SIG-X");
  assert.deepEqual(turn.usage, { inputTokens: 60, outputTokens: 8, cacheReadTokens: 40 });
  const generate = calls.find((c) => c.url.includes(":streamGenerateContent"))!;
  assert.equal(generate.auth, "Bearer new");
  const body = JSON.parse(generate.body);
  assert.equal(body.project, "proj-1");
  assert.equal(body.model, "gemini-2.5-pro");
  assert.equal(body.request.tools[0].functionDeclarations[0].parametersJsonSchema.properties.path.type, "string");
  assert.ok(turn.nativeContent);
  await provider.complete({model:'gemini-2.5-pro',system:'sei Talos',tools:[],maxTokens:1000,signal:new AbortController().signal,
    messages:[{role:'assistant',content:[{type:'text',text:turn.text},...turn.toolCalls],nativeContent:turn.nativeContent},
      {role:'tool',content:turn.toolCalls.map(call=>({type:'tool_result' as const,callId:call.id,output:'observed',isError:false}))}]});
  const replay=JSON.parse(calls.filter(call=>call.url.includes(':streamGenerateContent'))[1]!.body);
  assert.deepEqual(replay.request.contents[0].parts,turn.nativeContent.blocks);
  assert.equal(JSON.parse(readFileSync(join(dir, ".gemini", "oauth_creds.json"), "utf8")).access_token, "new");
  assert.equal(JSON.parse(readFileSync(join(dir, ".gemini", "oauth_creds.json"), "utf8")).scope, "x");
});
