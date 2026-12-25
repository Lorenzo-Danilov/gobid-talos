import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushTraces } from "../src/core/turn-traces.js";
import { measureTurn, metricsTarget } from "../src/core/turn-metrics.js";
import type { AgentEvent } from "../src/core/types.js";

type Attribute = { key: string; value: Record<string, unknown> };
type Point = { asInt?: string; asDouble?: number; count?: string; bucketCounts?: string[]; explicitBounds?: number[]; attributes: Attribute[] };
type Metric = { name: string; sum?: { aggregationTemporality: number; isMonotonic: boolean; dataPoints: Point[] }; histogram?: { aggregationTemporality: number; dataPoints: Point[] } };

const label = (point: Point, key: string) => point.attributes.find(item => item.key === key)?.value["stringValue"];
const usage = (model: string, costUsd?: number): AgentEvent => ({ type: "usage", persisted: true, record: { id: "u", sessionId: "chat", model, providerId: "p", at: 2,
  usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, ...(costUsd === undefined ? {} : { costUsd }) } } });

test("metrics follow the same switch, address and company rules as traces", t => {
  const sink = () => {};
  assert.equal(measureTurn({}, { sessionId: "s", model: "m" }, sink).sink, sink);
  assert.equal(metricsTarget({ TALOS_OTEL: "1" })!.url, "http://localhost:4318/v1/metrics");
  const own = { TALOS_OTEL: "1", OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: "http://direct/m", OTEL_EXPORTER_OTLP_HEADERS: "a=1,b=1", OTEL_EXPORTER_OTLP_METRICS_HEADERS: "b=2" };
  assert.equal(metricsTarget(own)!.url, "http://direct/m"); assert.deepEqual(metricsTarget(own)!.headers, { a: "1", b: "2" });
  const root = mkdtempSync(join(tmpdir(), "turn-metrics-")), file = join(root, "managed.json"); t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(file, JSON.stringify({ telemetryEndpoint: "https://otel.example.com" }));
  assert.equal(metricsTarget({ ...own, TALOS_OTEL: "0", TALOS_MANAGED_PERMISSIONS: file })!.url, "https://otel.example.com/v1/metrics");
});

test("a turn exports tokens, cost, duration, tools and errors without text or paths", async t => {
  let received = "", url = "";
  const server = createServer((request, response) => { url = request.url ?? ""; request.on("data", part => { received += part; }).on("end", () => response.end("{}")); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); t.after(() => server.close());
  const env = { TALOS_OTEL: "1", TALOS_MODELS_DEV: "0", OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  const seen: AgentEvent[] = [], metrics = measureTurn(env, { sessionId: "chat", model: "p/m" }, event => { seen.push(event); });
  const nested = measureTurn(env, { sessionId: "chat", model: "p/m" }, metrics.sink); assert.equal(nested.sink, metrics.sink);
  metrics.sink({ type: "tool_call", call: { type: "tool_call", id: "a", name: "bash", input: { command: "cat private.txt" } } });
  metrics.sink({ type: "tool_result", result: { type: "tool_result", callId: "a", output: "private output", isError: true } });
  metrics.sink({ type: "tool_call", call: { type: "tool_call", id: "b", name: "private name", input: {} } });
  metrics.sink(usage("p/m", 0.25)); metrics.sink(usage("p/m", 0.25)); metrics.sink(usage("lmstudio//home/private/model"));
  metrics.sink({ type: "error", message: "private failure" });
  metrics.finish(); metrics.finish();
  await flushTraces();
  assert.equal(url, "/v1/metrics"); assert.equal(seen.length, 7); assert.doesNotMatch(received, /private|home/);
  const found = JSON.parse(received).resourceMetrics[0].scopeMetrics[0].metrics as Metric[], metric = (name: string) => found.find(item => item.name === name)!;
  const tokens = metric("talos.tokens").sum!;
  assert.deepEqual([tokens.aggregationTemporality, tokens.isMonotonic], [1, true]);
  assert.equal(tokens.dataPoints.find(point => label(point, "gen_ai.token.type") === "cache_read" && label(point, "gen_ai.request.model") === "p/m")?.asInt, "200");
  assert.ok(tokens.dataPoints.some(point => label(point, "gen_ai.request.model") === "other"));
  assert.deepEqual(metric("talos.cost").sum!.dataPoints.map(point => [point.asDouble, label(point, "talos.cost.source")]), [[0.5, "reported"]]);
  assert.deepEqual(metric("talos.tool.calls").sum!.dataPoints.map(point => [label(point, "gen_ai.tool.name"), label(point, "outcome")]), [["bash", "error"], ["other", "interrupted"]]);
  assert.equal(label(metric("talos.errors").sum!.dataPoints[0]!, "error.type"), "turn_error");
  const duration = metric("talos.turn.duration").histogram!.dataPoints[0]!;
  assert.equal(duration.bucketCounts!.length, duration.explicitBounds!.length + 1); assert.equal(duration.count, "1");
  assert.equal(duration.bucketCounts!.filter(count => count === "1").length, 1);
});
