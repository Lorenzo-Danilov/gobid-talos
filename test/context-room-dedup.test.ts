import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lintContext } from "../src/gobidgroup/context-lint.js";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import { RoomMemory, formatRoomRecord } from "../src/gobidgroup/room-memory.js";
import { collectCandidates } from "../src/gobidgroup/candidate-collector.js";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import type { ContextStoreSnapshot } from "../src/gobidgroup/context-snapshot.js";

const now = 1_700_000_000_000;
function pair(scopeId = "current", external = false): ContextCandidate[] {
  const prefix = external ? `${scopeId}::` : "";
  const room = normalizeCandidate({
    id: `${prefix}R1`, kind: "room", domain: "rooms", scopeId,
    subject: "Parser checkpoint", summary: "Parser checkpoint", body: "Verified parser test.", createdAt: now,
  });
  return [{ ...room, id: `${prefix}E1`, subject: "R1" }, room];
}

test("room dedup: equivalent event/room mirrors collapse regardless of order", () => {
  for (const selected of [pair(), pair().reverse(), pair("older", true), pair("older", true).reverse()]) {
    const report = lintContext({ selected });
    assert.deepEqual(report.cleaned, [selected[0]]);
    assert.deepEqual(report.findings[0]?.ids, [selected[1]!.id]);
    assert.equal(report.ok, true);
  }
});

test("room dedup: preserve different bodies, confidence, dependencies, links and scopes", () => {
  const [event, room] = pair() as [ContextCandidate, ContextCandidate];
  for (const change of [
    { body: "Different verified result." }, { trust: "high" as const }, { dependency: true },
    { links: ["E99"] }, { scopeId: "other" }, { subject: "R2" }, { summary: "Different title" },
  ]) {
    assert.equal(lintContext({ selected: [{ ...event, ...change }, room] }).cleaned.length, 2);
  }
  assert.equal(lintContext({ selected: [room, { ...room, id: "R2" }] }).cleaned.length, 2);
  assert.equal(lintContext({ selected: [...pair(), ...pair("older", true)] }).cleaned.length, 2);
});

test("room dedup: stale mirrors cannot discard the active room; referenced identities survive", () => {
  const [event, room] = pair() as [ContextCandidate, ContextCandidate];
  assert.deepEqual(lintContext({ selected: [{ ...event, status: "superseded", supersededBy: room.id }, room] }).cleaned, [room]);
  for (const target of [event.id, room.id]) {
    const dependency = normalizeCandidate({ id: "D1", kind: "decision", summary: "Use the verified result", links: [target] });
    for (const selected of [[event, room, dependency], [room, event, dependency]]) {
      assert.ok(lintContext({ selected }).cleaned.some((candidate) => candidate.id === target));
    }
  }
});

test("compiler: real RoomMemory mirrors deliver one complete record per room with fewer tokens", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-room-dedup-"));
  try {
    const store = RoomMemory.open(dir, "current");
    for (let i = 1; i <= 3; i++) store.append(formatRoomRecord(`R${i}`, [
      { role: "user", content: [{ type: "text", text: `Parser test ${i}` }] },
      { role: "assistant", content: [{ type: "text", text: `Verified case ${i}; ${"assert parser; ".repeat(15)}` }] },
    ], now));
    const pool = collectCandidates({ sessionDir: dir, scopeId: "current" });
    assert.equal(pool.length, 6, "retain both identities in storage/retrieval; dedup only the rendered context");
    const makeSnapshot = (candidates: readonly ContextCandidate[]): ContextStoreSnapshot => ({
      key: "fixture", signature: "fixture", pool: candidates, packet: () => "",
      retrieve: (_query, limit) => candidates.slice(0, limit).map((candidate) => ({
        candidate, lexScore: 1, graphScore: 0, retrievalScore: 1, viaLink: false,
      })),
    });
    for (const capsuleMarket of [false, true]) {
      const input = { sessionDir: dir, scopeId: "current", userText: "parser test", now, totalTokens: 20_000, thresholds: { high: 0, mid: 0 }, capsuleMarket };
      const compiled = compileContext({ ...input, snapshot: makeSnapshot(pool) });
      const nonMirrors = pool.map((candidate) => candidate.id.startsWith("E") ? { ...candidate, subject: `Independent ${candidate.id}` } : candidate);
      const baseline = compileContext({ ...input, snapshot: makeSnapshot(nonMirrors) });
      assert.equal(compiled.report.cleaned.length, 3);
      assert.equal(new Set(compiled.report.cleaned.map((candidate) => candidate.body)).size, 3);
      assert.ok(compiled.tokensUsed < baseline.tokensUsed);
      assert.ok(compiled.report.ok);
      assert.equal(compiled.report.findings.find((finding) => finding.code === "duplicate")?.ids?.length, 3);
    }
    assert.equal(collectCandidates({ sessionDir: dir, scopeId: "current" }).length, 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
