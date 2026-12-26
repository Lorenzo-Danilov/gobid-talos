import { test } from "node:test";
import assert from "node:assert/strict";
import { CachePrefixAudit } from "../src/core/cache-prefix-audit.js";
import type { CompletionRequest } from "../src/core/types.js";
const base: CompletionRequest = { model: "claude-opus-5-5", system: "private system", effort: "medium", tools: [],
  messages: [{ role: "user", content: [{ type: "text", text: "private prompt" }] }], maxTokens: 100,
  signal: new AbortController().signal, turnContext: "plan pending" };

test("plan and appended tool results preserve the earlier request prefix without storing content", () => {
  const audit = new CachePrefixAudit();
  assert.equal(audit.observe("session", "claude-code", base).baseline, true);
  const next = audit.observe("session", "claude-code", { ...base, turnContext: "plan complete", messages: [...base.messages,
    { role: "assistant", content: [{ type: "tool_call", id: "call", name: "read_file", input: { path: "private path" } }] },
    { role: "tool", content: [{ type: "tool_result", callId: "call", output: "private output" }] }] });
  assert.deepEqual(next.changed, []); assert.equal(next.historyPrefixIntact, true);
  assert.equal(next.contextChanged, true); assert.equal(next.commonMessages, 1);
  assert.doesNotMatch(JSON.stringify(next), /private|plan pending|plan complete/);
});

test("audit identifies tool/system/effort changes and earlier history mutations", () => {
  const audit = new CachePrefixAudit(); audit.observe("s", "claude-code", base);
  const next = audit.observe("s", "claude-code", { ...base, effort: "high", system: "different",
    tools: [{ name: "changed", description: "changed", inputSchema: { type: "object" } }],
    messages: [{ role: "user", content: [{ type: "text", text: "rewritten" }] }] });
  assert.deepEqual(next.changed, ["effort", "system", "tools"]);
  assert.equal(next.firstChangedMessage, 0); assert.equal(next.historyPrefixIntact, false);
});

test("sessions and auxiliary requests remain isolated and old sessions are evicted", () => {
  const audit = new CachePrefixAudit(2);
  audit.observe("a", "claude-code", base);
  assert.equal(audit.observe("a", "claude-code", { ...base, usagePurpose: "auxiliary", system: "review" }).baseline, true);
  assert.equal(audit.observe("a", "claude-code", base).baseline, false);
  audit.observe("b", "claude-code", base);
  assert.equal(audit.observe("a", "claude-code", { ...base, usagePurpose: "auxiliary" }).baseline, true);
});

import { cacheMissCause } from "../src/core/cache-prefix-audit.js";

test("cacheMissCause names changed fields, rewritten history and idle time past the TTL", () => {
  let now = 0;
  const audit = new CachePrefixAudit(32, () => now);
  audit.observe("s", "claude-code", base);
  assert.equal(cacheMissCause(audit.last("s")!), undefined);
  now = 61 * 60_000;
  audit.observe("s", "claude-code", { ...base, effort: "high", messages: [{ role: "user", content: [{ type: "text", text: "rewritten" }] }] });
  assert.equal(cacheMissCause(audit.last("s")!), "effort cambiato, cronologia riscritta dal messaggio 1, inattività di 61 min, oltre la durata della cache");
  assert.match(cacheMissCause(audit.last("s")!, 3_600_000, true)!, /^effort changed, history rewritten from message 1, idle 61 min/);
  now += 60_000;
  audit.observe("s", "claude-code", { ...base, effort: "high", messages: [{ role: "user", content: [{ type: "text", text: "rewritten" }] }] });
  assert.equal(cacheMissCause(audit.last("s")!), undefined);
  audit.observe("s", "claude-code", { ...base, usagePurpose: "auxiliary", system: "other" });
  assert.deepEqual(audit.last("s")!.changed, []);
});

test("a long-lived audit reports the same history hashes as a fresh one", () => {
  const kept = new CachePrefixAudit(), rows = [...base.messages];
  for (let step = 0; step < 6; step += 1) {
    rows.push({ role: "assistant", content: [{ type: "text", text: `answer ${step}` }] });
    const request = { ...base, messages: [...rows], ...(step % 2 ? { cacheBlocks: { system: ["s"], prompt: [`p${step}`] } } : {}) } as unknown as CompletionRequest;
    const seen = kept.observe("s", "claude-code", request), fresh = new CachePrefixAudit().observe("s", "claude-code", structuredClone({ ...request, signal: undefined }) as unknown as CompletionRequest);
    assert.equal(seen.historyHash, fresh.historyHash);
    assert.equal(seen.toolsHash, fresh.toolsHash);
  }
});
