import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { flushTraces, traceTarget, traceTurn } from "../src/core/turn-traces.js";
import type { AgentEvent } from "../src/core/types.js";

type Exported = { name: string; spanId: string; parentSpanId?: string; status?: unknown; attributes: { key: string; value: Record<string, unknown> }[] };

test("traces stay off until someone turns them on", () => {
  const sink = () => {};
  assert.equal(traceTarget({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318" }), undefined);
  assert.equal(traceTurn({}, { sessionId: "s", model: "m" }, sink).sink, sink);
});

test("the standard variables choose address, headers and resource", () => {
  const target = traceTarget({ TALOS_OTEL: "1", OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318/", OTEL_EXPORTER_OTLP_HEADERS: "x-team=core%20dev,broken", OTEL_SERVICE_NAME: "agent", OTEL_RESOURCE_ATTRIBUTES: "team=a" })!;
  assert.equal(target.url, "http://collector:4318/v1/traces");
  assert.deepEqual(target.headers, { "x-team": "core dev" });
  assert.equal(target.resource["service.name"], "agent"); assert.equal(target.resource["team"], "a");
  assert.equal(traceTarget({ TALOS_OTEL: "on", OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://direct/traces" })!.url, "http://direct/traces");
});

test("a turn exports requests and tools without any content", async t => {
  let received = "";
  const server = createServer((request, response) => { request.on("data", part => { received += part; }).on("end", () => { assert.equal(request.url, "/v1/traces"); response.end("{}"); }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => server.close());
  const seen: AgentEvent[] = [];
  const trace = traceTurn({ TALOS_OTEL: "1", OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }, { sessionId: "chat-1", model: "p/m" }, event => { seen.push(event); });
  trace.sink({ type: "tool_call", call: { type: "tool_call", id: "a", name: "bash", input: { command: "cat private.txt" } } });
  trace.sink({ type: "tool_result", result: { type: "tool_result", callId: "a", output: "private output", isError: true } });
  trace.sink({ type: "tool_call", call: { type: "tool_call", id: "b", name: "read_file", input: { path: "/private/path" } } });
  trace.sink({ type: "usage", persisted: true, record: { id: "u", sessionId: "chat-1", model: "p/m", providerId: "p", at: 2000, requestStartedAt: 1000, usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.25 } } });
  trace.finish(new TypeError("private message")); trace.finish();
  await flushTraces();
  assert.equal(seen.length, 4);
  assert.doesNotMatch(received, /private/);
  const spans = JSON.parse(received).resourceSpans[0].scopeSpans[0].spans as Exported[];
  assert.deepEqual(spans.map(span => span.name), ["execute_tool bash", "chat p/m", "execute_tool read_file", "invoke_agent talos"]);
  const root = spans.at(-1)!, value = (span: Exported, key: string) => span.attributes.find(item => item.key === key)?.value;
  assert.equal(root.parentSpanId, undefined);
  assert.ok(spans.slice(0, -1).every(span => span.parentSpanId === root.spanId));
  assert.deepEqual(value(spans[1]!, "gen_ai.usage.input_tokens"), { intValue: "10" });
  assert.deepEqual(value(spans[1]!, "talos.cost_usd"), { doubleValue: 0.25 });
  assert.deepEqual(value(spans[2]!, "error.type"), { stringValue: "interrupted" });
  assert.deepEqual(value(root, "error.type"), { stringValue: "TypeError" });
  assert.deepEqual(spans[0]!.status, { code: 2 });
});

test("an unreachable collector never breaks or delays the turn", async () => {
  const trace = traceTurn({ TALOS_OTEL: "1", OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:1" }, { sessionId: "s", model: "m" }, () => {});
  trace.finish();
  await flushTraces();
});
