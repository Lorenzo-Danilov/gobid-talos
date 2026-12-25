import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bedrockCloud, ClaudeCloudProvider, vertexCloud } from "../src/providers/anthropic-cloud.js";
import { AwsCredentialSource, awsRegion, signAwsRequest } from "../src/providers/aws-auth.js";
import { awsEventsAsSse } from "../src/providers/aws-event-stream.js";
import { GoogleTokenSource } from "../src/providers/google-auth.js";
import { defaultRegistry } from "../src/providers/registry.js";
import type { CompletionRequest } from "../src/core/types.js";

const EVENTS = [
  { type: "message_start", message: { usage: { input_tokens: 12, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ciao è" } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } },
  { type: "message_stop" },
];
function frame(headers: Record<string, string>, payload: unknown): Buffer {
  const head = Buffer.concat(Object.entries(headers).map(([name, value]) => { const size = Buffer.alloc(3); size[0] = 7; size.writeUInt16BE(Buffer.byteLength(value), 1); return Buffer.concat([Buffer.from([name.length]), Buffer.from(name), size, Buffer.from(value)]); }));
  const body = Buffer.from(JSON.stringify(payload)), prelude = Buffer.alloc(12);
  prelude.writeUInt32BE(16 + head.length + body.length, 0); prelude.writeUInt32BE(head.length, 4);
  return Buffer.concat([prelude, head, body, Buffer.alloc(4)]);
}
const chunkFrame = (event: unknown) => frame({ ":message-type": "event", ":event-type": "chunk" }, { bytes: Buffer.from(JSON.stringify(event)).toString("base64") });
const request = (model: string): CompletionRequest => ({ model, system: "rules", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], tools: [], maxTokens: 100, signal: new AbortController().signal, advisorModel: "x", webSearch: true }) as unknown as CompletionRequest;
function home(t: TestContext): string { const root = mkdtempSync(join(tmpdir(), "claude-cloud-")); t.after(() => rmSync(root, { recursive: true, force: true })); return root; }
async function serve(t: TestContext, reply: (request: IncomingMessage, body: string) => { status?: number; body: Buffer | string }): Promise<string> {
  const server = createServer((incoming, response) => { let text = ""; incoming.on("data", part => { text += part; }).on("end", () => { const { status = 200, body } = reply(incoming, text); response.writeHead(status).end(body); }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("the signature matches the example published by AWS", () => {
  const headers = signAwsRequest({ method: "GET", url: "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08", headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" }, body: "", region: "us-east-1", service: "iam" },
    { accessKeyId: "AKIDEXAMPLE", secretAccessKey: ["wJalrXUtnFEMI/K7MDENG", "bPxRfiCYEXAMPLEKEY"].join("+") }, new Date("2015-08-30T12:36:00Z"));
  assert.equal(headers["authorization"], "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7");
});

test("Bedrock answers are read even when frames arrive in pieces", async () => {
  const bytes = Buffer.concat([chunkFrame({ a: 1 }), frame({ ":message-type": "exception", ":exception-type": "throttlingException" }, { message: "slow down" })]);
  const pieces = new ReadableStream<Uint8Array>({ start(controller) { for (let at = 0; at < bytes.length; at += 5) controller.enqueue(new Uint8Array(bytes.subarray(at, at + 5))); controller.close(); } });
  const text = await new Response(awsEventsAsSse(pieces)).text();
  assert.deepEqual(text.trim().split("\n\n").map(line => JSON.parse(line.slice(6))), [{ a: 1 }, { type: "error", error: { type: "throttlingException", message: "slow down" } }]);
});

test("AWS access comes from the environment, a profile or the official command", async t => {
  const root = home(t); mkdirSync(join(root, ".aws"));
  writeFileSync(join(root, ".aws", "credentials"), "[work]\naws_access_key_id = file-id\naws_secret_access_key = file-value\n");
  writeFileSync(join(root, ".aws", "config"), "[profile work]\nregion = eu-west-1\n");
  assert.equal((await new AwsCredentialSource({ HOME: root, AWS_ACCESS_KEY_ID: "env-id", AWS_SECRET_ACCESS_KEY: "v" }).get()).accessKeyId, "env-id");
  assert.equal((await new AwsCredentialSource({ HOME: root, AWS_PROFILE: "work" }).get()).accessKeyId, "file-id");
  assert.equal(awsRegion({ HOME: root, AWS_PROFILE: "work" }), "eu-west-1");
  let runs = 0;
  const source = new AwsCredentialSource({ HOME: root, AWS_PROFILE: "sso" }, async (_command, args) => { runs++; assert.ok(args.includes("sso")); return JSON.stringify({ AccessKeyId: `cli-${runs}`, SecretAccessKey: "v", SessionToken: "t", Expiration: new Date(Date.now() + 3600_000).toISOString() }); });
  assert.equal((await source.get()).accessKeyId, "cli-1"); assert.equal((await source.get()).accessKeyId, "cli-1"); assert.equal((await source.get(true)).accessKeyId, "cli-2");
  await assert.rejects(new AwsCredentialSource({ HOME: root }, async () => { throw new Error("missing"); }).get(), /aws sso login/);
});

test("a Bedrock turn sends the right body and renews an expired access once", async t => {
  const seen: { url?: string; authorization?: string; body: Record<string, unknown> }[] = [];
  const url = await serve(t, (incoming, body) => { seen.push({ url: incoming.url, authorization: incoming.headers.authorization, body: JSON.parse(body) }); return seen.length === 1 ? { status: 403, body: "expired" } : { body: Buffer.concat(EVENTS.map(chunkFrame)) }; });
  const env = { HOME: home(t), AWS_REGION: "eu-west-1", TALOS_MODELS_DEV: "0" };
  let runs = 0;
  const provider = new ClaudeCloudProvider(bedrockCloud(env, url, new AwsCredentialSource(env, async () => JSON.stringify({ AccessKeyId: `id-${++runs}`, SecretAccessKey: "v" }))), env);
  assert.ok(provider.models.every(model => model.startsWith("eu.anthropic.claude-")));
  const turn = await provider.complete(request("eu.anthropic.claude-haiku-4-5-20251001-v1:0"));
  assert.equal(turn.text, "ciao è"); assert.equal(turn.usage?.inputTokens, 12); assert.equal(turn.usage?.outputTokens, 7);
  assert.equal(seen[1]!.url, "/model/eu.anthropic.claude-haiku-4-5-20251001-v1%3A0/invoke-with-response-stream");
  assert.match(seen[1]!.authorization ?? "", /Credential=id-2\/\d{8}\/eu-west-1\/bedrock\/aws4_request/);
  assert.equal(seen[1]!.body["anthropic_version"], "bedrock-2023-05-31");
  for (const key of ["model", "stream", "tools"]) assert.equal(key in seen[1]!.body, false);
});

test("a Vertex turn signs in with a service account and streams the answer", async t => {
  const root = home(t), { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let token = "", call: { url?: string; authorization?: string; body: Record<string, unknown> } | undefined;
  const url = await serve(t, (incoming, body) => {
    if (incoming.url === "/token") { token = new URLSearchParams(body).get("assertion") ?? ""; return { body: JSON.stringify({ access_token: "google-access", expires_in: 3600 }) }; }
    call = { url: incoming.url, authorization: incoming.headers.authorization, body: JSON.parse(body) };
    return { body: EVENTS.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("") };
  });
  const file = join(root, "account.json");
  writeFileSync(file, JSON.stringify({ type: "service_account", client_email: "robot@example.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: `${url}/token`, project_id: "my-project" }));
  const env = { HOME: root, GOOGLE_APPLICATION_CREDENTIALS: file, GOOGLE_VERTEX_LOCATION: "europe-west1", TALOS_MODELS_DEV: "0" };
  const turn = await new ClaudeCloudProvider(vertexCloud(env, url), env).complete(request("claude-sonnet-5-5@default"));
  assert.equal(turn.text, "ciao è");
  const [head, claims, signature] = token.split(".") as [string, string, string];
  assert.ok(createVerify("RSA-SHA256").update(`${head}.${claims}`).verify(publicKey, signature, "base64url"));
  assert.equal(JSON.parse(Buffer.from(claims, "base64url").toString()).iss, "robot@example.com");
  assert.equal(call?.url, "/v1/projects/my-project/locations/europe-west1/publishers/anthropic/models/claude-sonnet-5-5@default:streamRawPredict");
  assert.equal(call?.authorization, "Bearer google-access");
  assert.equal(call?.body["anthropic_version"], "vertex-2023-10-16"); assert.equal(call?.body["stream"], true); assert.equal("model" in call!.body, false);
  await assert.rejects(new GoogleTokenSource({ HOME: join(root, "empty") }, async () => { throw new Error("missing"); }).get(new AbortController().signal), /gcloud auth application-default login/);
});

test("the clouds appear only when chosen, with the address the user set", () => {
  const base = { HOME: "/nonexistent", TALOS_NO_GLOBAL_CONFIG: "1", TALOS_MODELS_DEV: "0" };
  assert.equal(defaultRegistry(base, { detectOAuth: false }).get("amazon-bedrock"), undefined);
  const registry = defaultRegistry({ ...base, TALOS_BEDROCK: "1", AWS_REGION: "us-west-2", CLAUDE_CODE_USE_VERTEX: "1" }, { detectOAuth: false });
  assert.equal(registry.resolve("amazon-bedrock/us.anthropic.claude-sonnet-5-5")?.modelId, "us.anthropic.claude-sonnet-5-5");
  assert.ok(registry.resolve("google-vertex-anthropic/claude-opus-5-5@default"));
});
