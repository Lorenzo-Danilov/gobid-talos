import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSecretVariable } from "../src/core/internal-env.js";
import { AzureTokenSource } from "../src/providers/azure-auth.js";
import { azureDeployments, azureEndpoint, azureProvider } from "../src/providers/azure-openai.js";
import { defaultRegistry } from "../src/providers/registry.js";
import { providerRows } from "../src/tui/provider-menu.js";
import type { CompletionRequest } from "../src/core/types.js";

type After = { after(run: () => void): void };
interface Seen { readonly path: string; readonly headers: IncomingMessage["headers"]; readonly body: string }
const request = (over: Partial<CompletionRequest> = {}): CompletionRequest => ({ model: "produzione", system: "", messages: [{ role: "user", content: [{ type: "text", text: "ciao" }] }], tools: [], maxTokens: 50, signal: new AbortController().signal, ...over }) as unknown as CompletionRequest;
const answer = `data: ${JSON.stringify({ choices: [{ delta: { content: "salve" }, finish_reason: "stop" }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`;

async function server(t: After, reply: (seen: Seen, count: number) => { status?: number; body: string }): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const http = createServer((incoming, response) => { let body = ""; incoming.on("data", part => { body += part; }).on("end", () => {
    seen.push({ path: incoming.url ?? "", headers: incoming.headers, body });
    const { status = 200, body: text } = reply(seen.at(-1)!, seen.length);
    response.writeHead(status, { "content-type": text.startsWith("data:") ? "text/event-stream" : "application/json" }).end(text);
  }); });
  await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve)); t.after(() => http.close());
  return { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, seen };
}
function folder(t: After): string { const root = mkdtempSync(join(tmpdir(), "azure-")); t.after(() => rmSync(root, { recursive: true, force: true })); return root; }

test("with a key the deployment is called on the resource's v1 address", async t => {
  const azure = await server(t, () => ({ body: answer }));
  const provider = azureProvider({ AZURE_OPENAI_ENDPOINT: `${azure.url}/`, AZURE_OPENAI_API_KEY: "chiave-finta", AZURE_OPENAI_DEPLOYMENTS: "produzione, prova" })!;
  const turn = await provider.complete(request());
  assert.equal(turn.text, "salve");
  assert.deepEqual([turn.usage?.inputTokens, turn.usage?.outputTokens], [7, 3]);
  const [call] = azure.seen, body = JSON.parse(call!.body) as Record<string, unknown>;
  assert.equal(call!.path, "/openai/v1/chat/completions");
  assert.equal(call!.headers["api-key"], "chiave-finta");
  assert.equal(call!.headers.authorization, undefined);
  assert.deepEqual([body["model"], body["max_completion_tokens"], body["max_tokens"]], ["produzione", 50, undefined]);
  assert.deepEqual(provider.models, ["produzione", "prova"]);
});

test("a model that wants the Responses API is moved there, on the same resource and with the same key", async t => {
  const done = `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "fatto" })}\n\ndata: ${JSON.stringify({ type: "response.completed", response: { status: "completed", output: [], usage: { input_tokens: 1, output_tokens: 1 } } })}\n\n`;
  const azure = await server(t, seen => seen.path.endsWith("/responses") ? { body: done } : { status: 400, body: JSON.stringify({ error: { message: "Use /v1/responses instead" } }) });
  const provider = azureProvider({ AZURE_OPENAI_ENDPOINT: azure.url, AZURE_OPENAI_API_KEY: "chiave-finta" })!;
  assert.equal((await provider.complete(request({ model: "solo-responses" }))).text, "fatto");
  assert.deepEqual(azure.seen.map(call => call.path), ["/openai/v1/chat/completions", "/openai/v1/responses"]);
  assert.equal(azure.seen[1]!.headers["api-key"], "chiave-finta");
});

test("company access: the application signs in, the token is reused and renewed once if refused", async t => {
  const sign = await server(t, (_seen, count) => ({ body: JSON.stringify({ access_token: `gettone-${count}`, expires_in: 3600 }) }));
  let refused = false;
  const azure = await server(t, seen => refused && seen.headers.authorization === "Bearer gettone-1" ? { status: 401, body: "{}" } : { body: answer });
  const provider = azureProvider({ AZURE_OPENAI_ENDPOINT: azure.url, AZURE_AUTHORITY_HOST: sign.url, AZURE_TENANT_ID: "azienda", AZURE_CLIENT_ID: "app", AZURE_CLIENT_SECRET: "segreto-finto" })!;
  await provider.complete(request()); await provider.complete(request());
  assert.equal(sign.seen.length, 1);
  assert.equal(sign.seen[0]!.path, "/azienda/oauth2/v2.0/token");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(sign.seen[0]!.body)), { grant_type: "client_credentials", scope: "https://ai.azure.com/.default", client_id: "app", client_secret: "segreto-finto" });
  assert.equal(azure.seen[0]!.headers.authorization, "Bearer gettone-1");
  assert.equal(azure.seen[0]!.headers["api-key"], undefined);
  refused = true;
  assert.equal((await provider.complete(request())).text, "salve");
  assert.equal(azure.seen.at(-1)!.headers.authorization, "Bearer gettone-2");
  assert.equal(sign.seen.length, 2);
});

test("company access: an identity file, the az command and a ready token; a refusal says why", async t => {
  const signal = new AbortController().signal, root = folder(t), file = join(root, "identita"); writeFileSync(file, "prova-firmata\n");
  const sign = await server(t, (seen, count) => count === 1 ? { body: JSON.stringify({ access_token: "da-file", expires_in: 3600 }) } : { status: 401, body: JSON.stringify({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret.\r\nTrace ID: 1" }) });
  const identity = { AZURE_AUTHORITY_HOST: sign.url, AZURE_TENANT_ID: "azienda", AZURE_CLIENT_ID: "app" };
  assert.equal(await new AzureTokenSource({ ...identity, AZURE_FEDERATED_TOKEN_FILE: file }).get(signal), "da-file");
  assert.equal(new URLSearchParams(sign.seen[0]!.body).get("client_assertion"), "prova-firmata");
  await assert.rejects(new AzureTokenSource({ ...identity, AZURE_CLIENT_SECRET: "x" }).get(signal), error => /AADSTS7000215: Invalid client secret\.$/.test((error as Error).message));
  const calls: string[][] = [], run = async (command: string, args: readonly string[]) => { calls.push([command, ...args]); return JSON.stringify({ accessToken: "da-az", expires_on: Math.floor(Date.now() / 1000) + 3600 }); };
  const cli = new AzureTokenSource({ AZURE_OPENAI_SCOPE: "https://altro/.default" }, run, "linux");
  assert.equal(await cli.get(signal), "da-az"); await cli.get(signal);
  assert.deepEqual(calls, [["az", "account", "get-access-token", "--scope", "https://altro/.default", "--output", "json"]]);
  await new AzureTokenSource({}, run, "win32").get(signal);
  assert.deepEqual(calls[1]!.slice(0, 4), ["cmd.exe", "/d", "/c", "az"]);
  await assert.rejects(new AzureTokenSource({}, async () => { throw new Error("assente"); }, "linux").get(signal), /az login/);
  assert.equal(await new AzureTokenSource({ AZURE_OPENAI_AD_TOKEN: "pronto" }).get(signal), "pronto");
});

test("every usual way of writing the address leads to the same one, and a wrong one is said only when used", async () => {
  const expected = "https://ditta.openai.azure.com/openai/v1";
  for (const written of ["https://ditta.openai.azure.com", "https://ditta.openai.azure.com/", "https://ditta.openai.azure.com/openai", "https://ditta.openai.azure.com/openai/v1/", "https://ditta.openai.azure.com/openai/v1?api-version=preview"]) assert.equal(azureEndpoint({ AZURE_OPENAI_ENDPOINT: written }), expected);
  assert.equal(azureEndpoint({ AZURE_RESOURCE_NAME: "ditta" }), expected);
  assert.equal(azureEndpoint({ AZURE_OPENAI_ENDPOINT: "https://porta.ditta.it/ai/" }), "https://porta.ditta.it/ai/openai/v1");
  assert.equal(azureEndpoint({}), undefined);
  for (const wrong of ["http://ditta.openai.azure.com", "ditta"]) {
    const provider = azureProvider({ AZURE_OPENAI_ENDPOINT: wrong, AZURE_OPENAI_API_KEY: "chiave-finta" })!;
    await assert.rejects(provider.complete(request()), /AZURE_OPENAI_ENDPOINT/);
  }
});

test("Azure appears among the providers only when set up, and its secrets stay out of the commands Talos runs", t => {
  const base = { HOME: folder(t), TALOS_NO_GLOBAL_CONFIG: "1" }, options = { detectOAuth: false };
  assert.equal(defaultRegistry(base, options).get("azure"), undefined);
  const env = { ...base, AZURE_OPENAI_ENDPOINT: "https://ditta.openai.azure.com", AZURE_OPENAI_API_KEY: "chiave-finta", AZURE_OPENAI_DEPLOYMENTS: "produzione" };
  const registry = defaultRegistry(env, options);
  assert.equal(registry.resolve("azure/produzione")?.modelId, "produzione");
  assert.deepEqual(azureDeployments({ ...env, AZURE_OPENAI_DEPLOYMENTS: "a;b a" }), ["a", "b"]);
  assert.equal(defaultRegistry({ ...base, AZURE_OPENAI_ENDPOINT: "non valido" }, options).get("azure")?.id, "azure");
  const row = providerRows(env, registry, "").find(entry => entry.id === "azure");
  assert.deepEqual([row?.label, row?.kind, row?.configured], ["Azure OpenAI", "openai", true]);
  for (const name of ["AZURE_OPENAI_API_KEY", "AZURE_CLIENT_SECRET", "AZURE_OPENAI_AD_TOKEN"]) assert.equal(isSecretVariable(name, "valore"), true);
});
