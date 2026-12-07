import { strict as assert } from "node:assert";
import { cpus } from "node:os";
import { packRendered, renderEvidence } from "../src/gobidgroup/context-pack-render.js";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import { compileContext } from "../src/gobidgroup/context-window-compiler.js";
import type { ContextStoreSnapshot } from "../src/gobidgroup/context-snapshot.js";
import { selectWithMarket } from "../src/gobidgroup/context-market-selection.js";
import { scoreCandidate } from "../src/gobidgroup/context-scorer.js";

const now = 1_700_000_000_000;
const rooms = Array.from({ length: 12 }, (_, i) => normalizeCandidate({
  id: `R${i + 1}`, kind: "room", domain: "rooms", scopeId: "bench", createdAt: now,
  subject: `Parser checkpoint ${i + 1}`, summary: `Parser checkpoint ${i + 1}`,
  body: `Verified parser case ${i + 1}: ${"assert parsing result; ".repeat(12)}`,
  terms: ["parser", "checkpoint"],
}));
const pool = rooms.flatMap((room, i) => [{ ...room, id: `E${i + 1}`, subject: room.id }, room]);
const snapshot: ContextStoreSnapshot = {
  key: "bench", signature: "bench", pool, packet: () => "",
  retrieve: (_query, limit) => pool.slice(0, limit).map((candidate) => ({
    candidate, lexScore: 1, graphScore: 0, retrievalScore: 1, viaLink: false,
  })),
};
const compiled = compileContext({
  sessionDir: ".", scopeId: "bench", snapshot, now, userText: "parser checkpoint",
  totalTokens: 20_000, thresholds: { high: 0, mid: 0 },
});
const uniqueBodies = new Set(compiled.report.cleaned.map((candidate) => candidate.body)).size;
assert.equal(uniqueBodies, rooms.length, "every distinct room must survive");

function measure(name: string, iterations: number, run: () => unknown) {
  for (let i = 0; i < 10; i++) run();
  const samples = Array.from({ length: 7 }, () => {
    const cpu = process.cpuUsage();
    const start = performance.now();
    for (let i = 0; i < iterations; i++) run();
    const usage = process.cpuUsage(cpu);
    return { wallMs: performance.now() - start, cpuMs: (usage.user + usage.system) / 1000 };
  }).sort((a, b) => a.wallMs - b.wallMs);
  return { name, iterations, median: samples[3] };
}
const candidates: ContextCandidate[] = Array.from({ length: 1_000 }, (_, i) => ({ ...rooms[i % rooms.length]!, id: `note-${i}`, kind: "note" }));
const scores = candidates.slice(0, 80).map((candidate) => scoreCandidate(candidate, {
  query: "parser checkpoint", now, tokenBudget: 20_000, thresholds: { high: 0, mid: 0 },
}));
console.log(JSON.stringify({
  runtime: process.version, cpu: cpus()[0]?.model,
  context: { candidates: pool.length, rendered: compiled.report.cleaned.length, uniqueBodies, tokens: compiled.tokensUsed },
  measurements: [
    measure("pack-rendered-1000", 30, () => packRendered(candidates, renderEvidence, 200_000)),
    measure("market-selection-80", 30, () => selectWithMarket({ scored: scores, evidenceBudget: 12_000, memoryBudget: 8_000, now })),
  ],
}, null, 2));
