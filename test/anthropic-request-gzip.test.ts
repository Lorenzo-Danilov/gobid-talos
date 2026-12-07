import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { __resetRequestGzip, encodeRequestBody, sendAnthropicJson, wantsRequestGzip } from "../src/providers/anthropic.js";
import { RunTiming } from "../src/core/run-timing.js";
import type { Provider } from "../src/core/types.js";

const big = JSON.stringify({ messages: "conversazione ".repeat(10_000) });

test("gzip: solo sopra soglia, disattivabile, e il corpo si decomprime identico", () => {
  __resetRequestGzip();
  assert.equal(wantsRequestGzip("{}", {}), false);
  assert.equal(wantsRequestGzip(big, {}), true);
  assert.equal(wantsRequestGzip(big, { TALOS_ANTHROPIC_GZIP: "0" }), false);
  const encoded = encodeRequestBody(big, true);
  assert.equal(encoded.headers["content-encoding"], "gzip");
  assert.ok(encoded.sent < encoded.raw / 5);
  assert.equal(gunzipSync(encoded.body as Uint8Array).toString("utf8"), big);
  assert.deepEqual(encodeRequestBody(big, false), { body: big, headers: {}, raw: Buffer.byteLength(big), sent: Buffer.byteLength(big) });
});

test("gzip: se l'API rifiuta la codifica riprova senza e non la usa piu'", async () => {
  __resetRequestGzip();
  const tries: boolean[] = [];
  const res = await sendAnthropicJson(big, {}, async gzip => {
    tries.push(gzip);
    return gzip ? new Response("unsupported content-encoding", { status: 415 }) : new Response("ok");
  });
  assert.deepEqual(tries, [true, false]);
  assert.equal(await res.text(), "ok");
  assert.equal(wantsRequestGzip(big, {}), false);
  __resetRequestGzip();
  const other: boolean[] = [];
  const bad = await sendAnthropicJson(big, {}, async gzip => { other.push(gzip); return new Response("max_tokens: too large", { status: 400 }); });
  assert.deepEqual(other, [true], "un 400 di altro tipo non disattiva la compressione");
  assert.equal(bad.status, 400);
});

test("timing: registra dimensione inviata e originale della richiesta", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-req-size-")), timing = new RunTiming(dir, "req-size", {});
  const inner: Provider = { id: "t", models: [], complete: async req => {
    req.onTransport?.({ phase: "request", bytes: 120, rawBytes: 400 });
    req.onTransport?.({ phase: "connected" });
    return { text: "ok", toolCalls: [], stopReason: "end" };
  } };
  await timing.provider(inner).complete({ model: "m", system: "", messages: [], tools: [], signal: new AbortController().signal } as never);
  timing.finish(false, false);
  const rows = readFileSync(join(dir, "req-size.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line).data);
  const row = rows.find(r => r.event === "provider_request");
  assert.equal(row.bytes, 120); assert.equal(row.rawBytes, 400);
  assert.equal(rows.find(r => r.event === "provider_end").transportBytes, 0, "la richiesta non conta come dati ricevuti");
});
