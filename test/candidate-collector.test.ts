import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectCandidates } from "../src/gobidgroup/candidate-collector.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { DecisionStore, promoteDecisions } from "../src/gobidgroup/decision-promotion.js";
import { buildContextFabric, contextProjectKey } from "../src/gobidgroup/context-fabric.js";
import { buildMemoryPacket } from "../src/gobidgroup/memory-packet.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

test("candidate-collector: qualifica gli id esterni e preserva quelli correnti", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-candidates-"));
  MemoryStore.open(dir, "current").append({
    type: "note.added",
    domain: "notes",
    subject: "current",
    summary: "nota corrente",
    createdAt: 1,
  });
  MemoryStore.open(dir, "old").append({
    type: "note.added",
    domain: "notes",
    subject: "old",
    summary: "nota da altra sessione",
    createdAt: 2,
  });

  const candidates = collectCandidates({ sessionDir: dir, scopeId: "current" });
  assert.deepEqual(candidates.map((candidate) => candidate.id), ["E1", "old::E1"]);
  assert.deepEqual(candidates.map((candidate) => candidate.scopeId), ["current", "old"]);
});

test("candidate-collector: il cap conserva gli eventi piu recenti", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-candidates-"));
  const store = MemoryStore.open(dir, "current");
  for (let i = 1; i <= 121; i += 1) {
    store.append({
      type: "note.added",
      domain: "notes",
      subject: `note-${i}`,
      summary: i === 121 ? "latest needle" : `old-${i}`,
      createdAt: i,
    });
  }

  const candidates = collectCandidates({ sessionDir: dir, scopeId: "current", limit: 120 });
  assert.equal(candidates.length, 120);
  assert.equal(candidates.some((candidate) => candidate.id === "E1"), false);
  assert.equal(candidates.some((candidate) => candidate.id === "E121" && candidate.summary === "latest needle"), true);

  const defaultPool = collectCandidates({ sessionDir: dir, scopeId: "current" });
  assert.equal(defaultPool.length, 121, "il default non deve perdere memoria gia' a 120 eventi");
  assert.equal(defaultPool.some((candidate) => candidate.id === "E1"), true);
});

test("candidate-collector: il cap preserva dipendenze e link vecchi senza superare il limite", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-candidates-"));
  const store = MemoryStore.open(dir, "current");
  store.append({
    type: "bench.evidence",
    domain: "code",
    subject: "old prerequisite",
    summary: "evidenza vecchia richiesta dal nodo recente",
    createdAt: 1,
  });
  for (let i = 2; i <= 9; i += 1) {
    store.append({
      type: "note.added",
      domain: "notes",
      subject: `note-${i}`,
      summary: `recent-${i}`,
      createdAt: i,
      ...(i === 9 ? { links: [{ rel: "requires", target: "E1" }] } : {}),
    });
  }
  GobidGroupPlanStore.open(dir, "current").setCastle("master", "Consegna", ["Eseguire la verifica obbligatoria"]);

  const first = collectCandidates({ sessionDir: dir, scopeId: "current", limit: 5 });
  const repeated = collectCandidates({ sessionDir: dir, scopeId: "current", limit: 5 });

  assert.equal(first.some((candidate) => candidate.id === "E1"), true, "il target vecchio di un link deve restare recuperabile");
  assert.equal(first.some((candidate) => candidate.id === "master/T01"), true, "il task aperto e' una dipendenza obbligatoria");
  assert.equal(first.some((candidate) => candidate.id === "E9"), true, "la protezione non deve eliminare la coda recente");
  assert.equal(first.some((candidate) => candidate.id === "E2"), false, "una nota vecchia non protetta puo' essere troncata");
  assert.equal(first.length, 5, "le priorita' non devono espandere il cap");
  assert.deepEqual(repeated, first, "lo stesso store deve produrre lo stesso cap");
});

test("candidate-collector: DecisionStore resta kind decision anche cross-scope", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-candidates-"));
  const event = promoteDecisions(
    [{ role: "user", content: [{ type: "text", text: "Abbiamo deciso di usare SQLite per la cache locale." }] }],
    { now: 10, startNum: 1, task: "master/T03" },
  )[0]!;
  DecisionStore.open(dir, "old").append(event);

  const candidates = collectCandidates({ sessionDir: dir, scopeId: "current" });
  const decision = candidates.find((candidate) => candidate.id === "old::D1");
  assert.ok(decision);
  assert.equal(decision.kind, "decision");
  assert.equal(decision.domain, "decisions");
  assert.match(decision.body, /SQLite/i);
  assert.deepEqual(decision.links, ["old::master/T03"]);
});

test("candidate-collector: projectKey esclude scope di repository omonimi ma conserva le sessioni dello stesso progetto", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-candidates-project-"));
  const dir = join(root, "sessions");
  const alpha = join(root, "org-alpha", "service");
  const beta = join(root, "org-beta", "service");
  mkdirSync(alpha, { recursive: true });
  mkdirSync(beta, { recursive: true });

  buildContextFabric({
    sessionDir: dir, frameId: "alpha-old", memoryScopeId: "alpha-old", cwd: alpha,
    selection: "auto", userText: "debug alpha ledger checksum", now: 1,
  });
  buildContextFabric({
    sessionDir: dir, frameId: "alpha-current", memoryScopeId: "alpha-current", cwd: alpha,
    selection: "auto", userText: "continua", now: 2,
  });
  buildContextFabric({
    sessionDir: dir, frameId: "beta-session", memoryScopeId: "beta-session", cwd: beta,
    selection: "auto", userText: "debug beta webhook signature", now: 3,
  });
  MemoryStore.open(dir, "alpha-old").append({
    id: "A1", type: "bench.evidence", domain: "code", subject: "alpha old", summary: "alpha ledger", createdAt: 1,
  });
  MemoryStore.open(dir, "alpha-current").append({
    id: "A2", type: "bench.evidence", domain: "code", subject: "alpha current", summary: "alpha checksum", createdAt: 2,
  });
  MemoryStore.open(dir, "beta-session").append({
    id: "B1", type: "bench.evidence", domain: "code", subject: "beta", summary: "beta webhook", createdAt: 3,
  });

  const candidates = collectCandidates({
    sessionDir: dir,
    scopeId: "alpha-current",
    projectKey: contextProjectKey(alpha),
  });
  assert.deepEqual(candidates.map((candidate) => candidate.id), ["A2", "alpha-old::A1"]);
  assert.equal(candidates.some((candidate) => candidate.id.includes("B1")), false);
  assert.notEqual(contextProjectKey(alpha), contextProjectKey(beta));

  const packet = buildMemoryPacket({
    sessionDir: dir,
    scopeId: "alpha-current",
    projectKey: contextProjectKey(alpha),
  });
  assert.match(packet, /alpha ledger/i);
  assert.doesNotMatch(packet, /beta webhook/i);
});

test("candidate-collector: i simboli locali restano in archivio e non diventano prove del turno", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-candidates-"));
  const store = MemoryStore.open(dir, "current");
  const symbol = (name: string, exported: boolean, payload: Record<string, unknown> = {}) => store.append({
    type: "code.symbol.changed", domain: "code", subject: `src/a.ts#${name}`, summary: `added const ${name}`,
    body: `DEFINIZIONI\n@simbolo[src/a.ts#${name}]: kind=const, exported=${exported}, line=1`, payload, createdAt: 1,
  });
  symbol("v", false);
  symbol("localeNuovo", false, { exported: false });
  symbol("PUBLIC_LIMIT", true);
  symbol("publicNuovo", true, { exported: true });
  store.append({ type: "code.contract.changed", domain: "code", subject: "src/a.ts#run", summary: "contratto run: export function run()", createdAt: 2 });
  store.append({ type: "note.added", domain: "notes", subject: "nota", summary: "nota corrente", createdAt: 3 });
  store.append({ type: "code.import.added", domain: "code", subject: "src/a.ts -> ./b.js", summary: "import ./b.js in src/a.ts", createdAt: 3 });
  store.append({ type: "code.contract.changed", domain: "code", subject: "src/a.ts#run", summary: "contratto run: export function run()", createdAt: 4 });
  store.append({ type: "code.contract.changed", domain: "code", subject: "test/a.test.ts#fake", summary: "contratto fake: export function fake()",
    payload: { file: "test/a.test.ts" }, createdAt: 5 });
  MemoryStore.open(dir, "old").append({ type: "code.symbol.changed", domain: "code", subject: "src/b.ts#tmp",
    summary: "added const tmp", body: "@simbolo[src/b.ts#tmp]: kind=const, exported=false, line=2", createdAt: 4 });

  const summaries = collectCandidates({ sessionDir: dir, scopeId: "current" }).map((candidate) => candidate.summary);
  assert.ok(!summaries.includes("added const v"));
  assert.ok(!summaries.includes("added const localeNuovo"));
  assert.ok(!summaries.includes("added const tmp"), "vale anche per le altre sessioni del progetto");
  assert.ok(summaries.includes("added const PUBLIC_LIMIT"));
  assert.ok(summaries.includes("added const publicNuovo"));
  assert.ok(summaries.some((summary) => summary.startsWith("contratto run")));
  assert.ok(summaries.includes("nota corrente"));
  assert.ok(!summaries.includes("import ./b.js in src/a.ts"), "anche gli import sono cronaca");
  assert.equal(summaries.filter((summary) => summary.startsWith("contratto run")).length, 1, "un contratto riletto compare una volta");
  assert.ok(!summaries.some((summary) => summary.startsWith("contratto fake")), "i file di test non hanno contratti");
  assert.equal(store.count(), 9, "l'archivio resta intero");
});

test("candidate-collector: un simbolo esportato gia' descritto dal suo contratto compare una volta sola", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-candidates-"));
  const store = MemoryStore.open(dir, "current");
  const symbol = "src/a.ts#LIMIT";
  store.append({ type: "code.symbol.changed", domain: "code", subject: symbol, summary: "added const LIMIT",
    body: "@simbolo[src/a.ts#LIMIT]: kind=const, exported=true, line=1", payload: { symbol, exported: true, file: "src/a.ts" }, createdAt: 1 });
  store.append({ type: "code.contract.changed", domain: "code", subject: symbol, summary: "contratto LIMIT: export const LIMIT = 3",
    payload: { symbol, file: "src/a.ts" }, createdAt: 2 });
  store.append({ type: "code.symbol.changed", domain: "code", subject: "src/a.ts#Solo", summary: "added class Solo",
    body: "@simbolo[src/a.ts#Solo]: kind=class, exported=true, line=9", payload: { symbol: "src/a.ts#Solo", exported: true, file: "src/a.ts" }, createdAt: 3 });

  const summaries = collectCandidates({ sessionDir: dir, scopeId: "current" }).map((candidate) => candidate.summary);
  assert.ok(!summaries.includes("added const LIMIT"));
  assert.ok(summaries.includes("contratto LIMIT: export const LIMIT = 3"));
  assert.ok(summaries.includes("added class Solo"), "senza contratto il simbolo esportato resta");
});

test("candidate-collector: il contratto di un simbolo rimosso o rinominato non resta fra le prove", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-candidates-"));
  const store = MemoryStore.open(dir, "current");
  const contract = (name: string, at: number) => store.append({ type: "code.contract.changed", domain: "code", subject: `src/a.ts#${name}`,
    summary: `contratto ${name}: export function ${name}()`, payload: { symbol: `src/a.ts#${name}`, file: "src/a.ts" }, createdAt: at });
  const removed = (name: string, at: number) => store.append({ type: "code.symbol.changed", domain: "code", subject: `src/a.ts#${name}`,
    summary: `removed function ${name}`, body: `@simbolo[src/a.ts#${name}]: kind=function, exported=true, line=1`,
    payload: { symbol: `src/a.ts#${name}`, change: "removed", exported: true, file: "src/a.ts" }, createdAt: at });
  contract("oldName", 1);
  contract("kept", 2);
  removed("oldName", 3);
  contract("back", 4);
  removed("back", 5);
  contract("back", 6);

  const summaries = collectCandidates({ sessionDir: dir, scopeId: "current" }).map((candidate) => candidate.summary);
  assert.ok(!summaries.some((summary) => summary.startsWith("contratto oldName")), "la firma non esiste piu'");
  assert.ok(summaries.includes("removed function oldName"), "la rimozione resta visibile");
  assert.ok(summaries.some((summary) => summary.startsWith("contratto kept")));
  assert.ok(summaries.some((summary) => summary.startsWith("contratto back")), "un simbolo ricreato torna ad avere il contratto");
  assert.ok(!summaries.includes("removed function back"));
});
