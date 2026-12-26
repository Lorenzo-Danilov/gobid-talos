import { test } from "node:test";
import assert from "node:assert/strict";
import { AnthropicProvider } from "../src/providers/anthropic.js";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";
import { forgetStrictRefusals, strictSchema, strictPlan } from "../src/providers/strict-tools.js";
import type { CompletionRequest, ToolDef } from "../src/core/types.js";

const ON = { TALOS_STRICT_TOOLS: "1", TALOS_NO_GLOBAL_CONFIG: "1" };
const closed = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });
const TEXT = { type: "string", description: "x" };
const tool = (name: string, inputSchema: unknown): ToolDef => ({ name, description: name, inputSchema }) as ToolDef;
const TOOLS = [tool("chiuso", closed({ a: TEXT })), tool("facoltativo", closed({ a: TEXT, b: TEXT }, ["a"])), tool("libero", { type: "object", properties: { a: { type: "object" } } })];
const request = (tools = TOOLS): CompletionRequest => ({ model: "m", system: "", messages: [{ role: "user", content: [{ type: "text", text: "x" }] }], tools, maxTokens: 10, signal: new AbortController().signal }) as unknown as CompletionRequest;

function network(t: { after(run: () => void): void }, answers: readonly [number, string][]) {
  const original = globalThis.fetch, bodies: { tools: Record<string, unknown>[] }[] = []; let at = 0;
  t.after(() => { globalThis.fetch = original; forgetStrictRefusals(); });
  globalThis.fetch = (async (_url: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); const [status, text] = answers[Math.min(at++, answers.length - 1)]!; return new Response(text, { status }); }) as unknown as typeof fetch;
  return bodies;
}

test("only schemas the service accepts as they are count as compatible", () => {
  const nested = closed({ list: { type: "array", items: closed({ n: { type: "integer" } }) }, pick: { type: "string", enum: ["a"] }, or: { anyOf: [TEXT, { type: "null" }] } });
  for (const dialect of ["openai", "anthropic", "cerebras"] as const) {
    assert.deepEqual(strictSchema(nested, dialect), nested, dialect);
    for (const wrong of [undefined, {}, TEXT, { type: "object" }, { type: "object", properties: {} }, closed({ a: { type: "object" } }), closed({ a: { type: "array" } }), closed({ a: { oneOf: [TEXT] } }), closed({ a: {} }), { ...closed({}), additionalProperties: {} }, closed({ a: { $ref: "#" } })])
      assert.equal(strictSchema(wrong, dialect), undefined, dialect + JSON.stringify(wrong));
  }
  assert.deepEqual(["openai", "anthropic", "cerebras"].map(dialect => Boolean(strictSchema(TOOLS[1]!.inputSchema, dialect as "openai"))), [false, true, false]);
  assert.deepEqual(["openai", "anthropic", "cerebras"].map(dialect => Boolean(strictSchema(closed({ a: { type: "integer", minimum: 1 } }), dialect as "openai"))), [true, false, false]);
});

test("an object that says nothing about other fields is closed in the copy that is sent", () => {
  const written = { type: "object", properties: { a: { type: "object", properties: { b: TEXT }, required: ["b"] } }, required: ["a"] }, before = JSON.stringify(written);
  assert.deepEqual(strictSchema(written, "openai"), closed({ a: closed({ b: TEXT }) })); assert.equal(JSON.stringify(written), before);
  assert.deepEqual(strictSchema({ type: "object", properties: { a: TEXT } }, "anthropic"), closed({ a: TEXT }, []));
});

test("it stays off by default and for services that do not document it", () => {
  const names = (base: string, env: NodeJS.ProcessEnv = ON, tools = TOOLS) => [...strictPlan(tools, base, "m", env).schemas.keys()];
  assert.deepEqual(names("https://api.openai.com/v1", { TALOS_NO_GLOBAL_CONFIG: "1" }), []);
  assert.deepEqual(names("https://api.openai.com/v1"), ["chiuso"]);
  assert.deepEqual(names("https://api.anthropic.com"), ["chiuso", "facoltativo"]);
  assert.deepEqual([names("https://api.groq.com/openai/v1"), names("https://proxy.example/api.openai.com"), names("https://api.cerebras.ai/v1")], [[], [], []]);
  assert.deepEqual(names("https://api.cerebras.ai/v1", ON, [TOOLS[0]!]), ["chiuso"]);
});

test("a refused schema is sent again without strict and not tried again for that model", async t => {
  const provider = new OpenAICompatProvider("openai", "OpenAI", "https://api.openai.com/v1", "k", [], {}, "compatible", ON);
  const bodies = network(t, [[400, '{"error":{"message":"Invalid schema for function chiuso"}}'], [200, "data: [DONE]\n\n"]]);
  await provider.complete(request()); await provider.complete(request());
  assert.deepEqual(bodies.map(body => body.tools.map(item => (item["function"] as Record<string, unknown>)["strict"])), [[true, undefined, undefined], [undefined, undefined, undefined], [undefined, undefined, undefined]]);
});

test("a schema wrong in any case fails once, without a loop", async t => {
  const provider = new OpenAICompatProvider("openai", "OpenAI", "https://api.openai.com/v1", "k", [], {}, "compatible", ON);
  const bodies = network(t, [[400, "Invalid schema"]]);
  assert.equal((await provider.complete(request())).stopReason, "error"); assert.equal(bodies.length, 2);
});

test("Anthropic receives strict next to the schema and falls back the same way", async t => {
  const before = { strict: process.env["TALOS_STRICT_TOOLS"] }; process.env["TALOS_STRICT_TOOLS"] = "1";
  t.after(() => { if (before.strict === undefined) delete process.env["TALOS_STRICT_TOOLS"]; else process.env["TALOS_STRICT_TOOLS"] = before.strict; });
  const bodies = network(t, [[400, "Schema is too complex for compilation."], [400, "altro"]]);
  await new AnthropicProvider("k").complete(request());
  assert.deepEqual(bodies.map(body => body.tools.map(item => item["strict"])), [[true, true, undefined], [undefined, undefined, undefined]]);
});

