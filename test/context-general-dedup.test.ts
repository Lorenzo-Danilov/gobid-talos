import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import { lintContext } from "../src/gobidgroup/context-lint.js";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import type { ContextStoreSnapshot } from "../src/gobidgroup/context-snapshot.js";

const base = normalizeCandidate({
  id: "A", kind: "decision", domain: "decisions", scopeId: "current", trust: "high",
  subject: "Parser", summary: "Use parser v2", body: "Verified parser v2", terms: ["parser", "v2"], createdAt: 100,
});

test("general dedup: only identical content and semantic metadata collapse, in either order", () => {
  const copy = { ...base, id: "B", terms: ["v2", "parser"] };
  for (const pair of [[base, copy], [copy, base]]) {
    assert.equal(lintContext({ selected: pair }).cleaned.length, 1);
  }
  const changes: readonly Partial<ContextCandidate>[] = [
    { scopeId: "other" }, { trust: "low" }, { dependency: true }, { links: ["proof"] },
    { terms: ["different"] }, { createdAt: 200 }, { body: "Another result" },
  ];
  for (const change of changes) {
    const different = { ...base, id: "B", ...change };
    for (const pair of [[base, different], [different, base]]) {
      assert.equal(lintContext({ selected: pair }).cleaned.length, 2, JSON.stringify(change));
    }
  }
});

test("general dedup: preserves linked identities of every kind and ignores stale duplicates", () => {
  for (const kind of ["decision", "note", "task", "file", "event", "asset"] as const) {
    const a = { ...base, kind };
    const b = { ...a, id: "B" };
    for (const id of [a.id, b.id]) {
      const ref = normalizeCandidate({ id: "REF", kind: "note", summary: "Reference", links: [id] });
      for (const selected of [[a, b, ref], [b, a, ref]]) {
        assert.ok(lintContext({ selected }).cleaned.some(c => c.id === id), `${kind}/${id}`);
      }
    }
    assert.deepEqual(lintContext({ selected: [{ ...b, status: "superseded", supersededBy: a.id }, a] }).cleaned, [a]);
  }
});

test("general dedup: compiler retains scope, stronger evidence and linked target with market on/off", () => {
  const a = { ...base, id: "other::D1", scopeId: "other", trust: "low" as const };
  const b = { ...base, id: "D1" };
  const ref = normalizeCandidate({ id: "REF", kind: "note", summary: "Parser evidence", links: [b.id], terms: ["parser"] });
  const pool = [a, b, ref];
  const snapshot: ContextStoreSnapshot = {
    key: "test", signature: "test", pool, packet: () => "",
    retrieve: () => pool.map(candidate => ({ candidate, lexScore: 1, graphScore: 0, retrievalScore: 1, viaLink: false })),
  };
  for (const capsuleMarket of [false, true]) {
    const compiled = compileContext({ sessionDir: ".", scopeId: "current", userText: "parser", snapshot,
      totalTokens: 20000, thresholds: { high: 0, mid: 0 }, capsuleMarket, now: 200 });
    assert.ok(compiled.report.cleaned.some(c => c.id === a.id));
    assert.ok(compiled.report.cleaned.some(c => c.id === b.id && c.trust === "high"));
    assert.ok(compiled.report.ok);
  }
});
