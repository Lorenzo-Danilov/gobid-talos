import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeTerms, pickObjective, refreshSessionIndex, searchSessions } from "../src/gobidgroup/session-search.js";

const MAX_LINE_CHARS = 120_000;
const MAX_TEXT = 240_000;

function referenceLine(line: string): { role: string; text: string; ts: number } | null {
  if (!line || line.length > MAX_LINE_CHARS || !line.includes("\"message\"")) return null;
  let row: Record<string, unknown>;
  try { row = JSON.parse(line) as Record<string, unknown>; } catch { return null; }
  const message = row["message"] as { role?: unknown; content?: unknown } | undefined;
  if (!message) return null;
  const role = String(message.role ?? "");
  if (role !== "user" && role !== "assistant") return null;
  const parts: string[] = [];
  for (const block of Array.isArray(message.content) ? message.content : []) {
    const item = block as { type?: unknown; text?: unknown };
    if (String(item.type ?? "") === "text" && typeof item.text === "string") parts.push(item.text);
  }
  if (typeof message.content === "string") parts.push(message.content);
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  return text ? { role, text, ts: Number(row["ts"]) || 0 } : null;
}

function reference(file: string) {
  let turns = 0, startedAt = 0, endedAt = 0, size = 0;
  const users: string[] = [], chunks: string[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const parsed = referenceLine(line);
    if (!parsed) continue;
    turns++;
    if (parsed.ts) { if (!startedAt) startedAt = parsed.ts; endedAt = parsed.ts; }
    if (parsed.role === "user" && users.length < 6) users.push(parsed.text);
    if (size < MAX_TEXT) { chunks.push(parsed.text); size += parsed.text.length; }
  }
  const counts = new Map<string, number>();
  for (const term of normalizeTerms(chunks.join("\n"))) counts.set(term, (counts.get(term) ?? 0) + 1);
  const terms = Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 160));
  const stat = statSync(file);
  return { turns, objective: pickObjective(users), startedAt: startedAt || stat.mtimeMs, endedAt: endedAt || stat.mtimeMs, terms };
}

const msg = (ts: number, role: string, text: string) => JSON.stringify({ id: `n${ts}`, parentId: null, ts, message: { role, content: [{ type: "text", text }] } }) + "\n";

function assertMatchesReference(dir: string, name: string): void {
  const entry = refreshSessionIndex(dir).entries.find((e) => e.file === name);
  const want = reference(join(dir, name));
  if (!want.turns) { assert.equal(entry, undefined); return; }
  assert.ok(entry, name);
  assert.deepEqual({ turns: entry.turns, objective: entry.objective, startedAt: entry.startedAt, endedAt: entry.endedAt, terms: entry.terms }, want);
}

test("session index: growing transcripts read incrementally give the same entry as a full read", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-ssscan-"));
  const file = join(dir, "s-cresce.jsonl");
  writeFileSync(file, '{"type":"timing","data":{}}\n' + msg(1, "user", "[COLLABORATORE] boilerplate") + msg(2, "assistant", "perché città 漢字 sidebar"));
  assertMatchesReference(dir, "s-cresce.jsonl");
  for (let round = 0; round < 6; round++) {
    appendFileSync(file, msg(10 + round, "user", `obiettivo ${round} cache memoria`) + msg(20 + round, "assistant", "x ".repeat(30_000 + round)));
    appendFileSync(file, JSON.stringify({ id: "t", message: { role: "tool", content: [{ type: "text", text: "y".repeat(400_000) }] } }) + "\n");
    assertMatchesReference(dir, "s-cresce.jsonl");
  }
  appendFileSync(file, msg(99, "user", "riga finale senza a capo").trimEnd());
  assertMatchesReference(dir, "s-cresce.jsonl");
  appendFileSync(file, "\n" + msg(100, "assistant", "dopo il frammento"));
  assertMatchesReference(dir, "s-cresce.jsonl");
  appendFileSync(file, '{"id":"rotta","message":{"role":"user","content":"met');
  assertMatchesReference(dir, "s-cresce.jsonl");
  appendFileSync(file, 'à"}}\n');
  assertMatchesReference(dir, "s-cresce.jsonl");
  writeFileSync(file, msg(500, "user", "sostituito"));
  assertMatchesReference(dir, "s-cresce.jsonl");
});

test("session index: lines larger than a read block and split across blocks are handled like a full read", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-ssscan-"));
  const file = join(dir, "s-grande.jsonl");
  const huge = (n: number, role: string) => JSON.stringify({ id: `h${n}`, ts: n, message: { role, content: [{ type: "text", text: "z".repeat(1_500_000 + n) }] } }) + "\n";
  const medium = (n: number) => msg(n, "assistant", "w ".repeat(55_000) + `medio ${n}`);
  let body = "";
  for (let i = 0; i < 6; i++) body += msg(i, "user", `domanda ${i} sidebar`) + huge(i, i % 2 ? "assistant" : "tool") + medium(100 + i);
  writeFileSync(file, body);
  assertMatchesReference(dir, "s-grande.jsonl");
  appendFileSync(file, huge(50, "user").slice(0, 900_000));
  assertMatchesReference(dir, "s-grande.jsonl");
  appendFileSync(file, huge(50, "user").slice(900_000) + msg(60, "user", "dopo la riga enorme"));
  assertMatchesReference(dir, "s-grande.jsonl");
  assert.deepEqual(searchSessions(dir, "medio")[0]!.snippets.length, 2);
});

test("session index: unchanged files do not rewrite the index file", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-ssscan-"));
  writeFileSync(join(dir, "s-a.jsonl"), msg(1, "user", "sidebar tema colore"));
  refreshSessionIndex(dir);
  const index = join(dir, "session-index.json");
  utimesSync(index, 1000, 1000);
  refreshSessionIndex(dir);
  searchSessions(dir, "sidebar");
  assert.equal(statSync(index).mtimeMs, 1000_000);
  appendFileSync(join(dir, "s-a.jsonl"), msg(2, "assistant", "risposta"));
  refreshSessionIndex(dir);
  assert.notEqual(statSync(index).mtimeMs, 1000_000);
});

test("session search: snippets stop at the first matches and equal a full scan", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-ssscan-"));
  const lines = [msg(1, "user", "parliamo di sidebar"), msg(2, "assistant", "nessun termine"), msg(3, "assistant", "la sidebar segue il tema")];
  writeFileSync(join(dir, "s-snip.jsonl"), lines.join("") + msg(4, "user", "ancora sidebar").repeat(3) + msg(5, "user", "sidebar finale senza a capo").trimEnd());
  const hit = searchSessions(dir, "sidebar")[0]!;
  assert.deepEqual(hit.snippets, ["utente: parliamo di sidebar", "agente: la sidebar segue il tema"]);
  writeFileSync(join(dir, "s-coda.jsonl"), msg(1, "user", "solo coda") + msg(2, "user", "vault coda").trimEnd());
  assert.deepEqual(searchSessions(dir, "vault")[0]!.snippets, ["utente: vault coda"]);
});

test("session index: beyond the cap the most recent transcripts are indexed", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-ssscan-"));
  for (let i = 0; i < 405; i++) {
    const file = join(dir, `s-${String(i).padStart(3, "0")}.jsonl`);
    writeFileSync(file, msg(i, "user", `sessione numero ${i}`));
    utimesSync(file, 1000 + i, 1000 + i);
  }
  const ids = refreshSessionIndex(dir).entries.map((entry) => entry.id);
  assert.equal(ids.length, 400);
  for (const old of ["s-000", "s-001", "s-002", "s-003", "s-004"]) assert.ok(!ids.includes(old), old);
  assert.ok(ids.includes("s-404"));
});
