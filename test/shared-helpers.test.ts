import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { clamp01, distinct, distinctNonEmpty, isRecord, nowIso } from "../src/core/values.js";
import { readJsonObject } from "../src/core/json-file.js";
import { estimateTokens } from "../src/core/token-estimate.js";
import { sleepUnlessAborted } from "../src/core/abortable-sleep.js";

test("value helpers keep the behaviour of the copies they replace", () => {
  assert.equal(isRecord({}), true);
  for (const value of [null, [], "x", 1, undefined]) assert.equal(isRecord(value), false);
  assert.deepEqual([Number.NaN, -1, 0, 0.25, 1, 7].map(clamp01), [0, 0, 0, 0.25, 1, 1]);
  assert.deepEqual(distinct(["b", "", "a", "b", ""]), ["b", "", "a"]);
  assert.deepEqual(distinctNonEmpty(["b", "", "a", "b"]), ["b", "a"]);
  assert.match(nowIso(), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.deepEqual(["", "a", "abcd", "abcde"].map(estimateTokens), [0, 1, 1, 2]);
});

test("readJsonObject returns only JSON objects", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-json-"));
  const write = (name: string, text: string): string => { const path = join(dir, name); writeFileSync(path, text); return path; };
  assert.deepEqual(readJsonObject(write("o.json", '{"a":1}')), { a: 1 });
  assert.equal(readJsonObject(write("a.json", "[1]")), null);
  assert.equal(readJsonObject(write("b.json", "{rotto")), null);
  assert.equal(readJsonObject(join(dir, "assente.json")), null);
});

test("sleepUnlessAborted resolves after the delay and rejects on abort", async () => {
  await sleepUnlessAborted(1, new AbortController().signal);
  const controller = new AbortController();
  const pending = sleepUnlessAborted(10_000, controller.signal);
  controller.abort();
  await assert.rejects(pending, /interrotto/);
  await assert.rejects(sleepUnlessAborted(1, controller.signal), /interrotto/);
});
