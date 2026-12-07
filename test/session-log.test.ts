import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session, listSessions } from "../src/core/session.js";
import {
  appendSessionRecords,
  migrateLegacyFile,
  parseJsonLines,
  readSessionRecords,
  sessionDataDir,
  sessionLogFile,
  sessionRecordsSignature,
} from "../src/core/session-log.js";
import { readSessionUsage, saveSessionUsage } from "../src/core/session-usage.js";

const dir = () => mkdtempSync(join(tmpdir(), "talos-session-log-"));
const user = (text: string) => ({ role: "user" as const, content: [{ type: "text" as const, text }] });

test("file unico: le righe tipizzate convivono con la cronologia senza diventare nodi", () => {
  const base = dir();
  const session = Session.create(base, "s-uno");
  session.append(user("ciao"));
  appendSessionRecords(base, "s-uno", [{ type: "timing", data: { event: "run_start" } }]);
  session.append(user("di nuovo"));
  appendFileSync(sessionLogFile(base, "s-uno"), '{"type":"memory","data":{"id":"E1"\n');
  const loaded = Session.load(base, "s-uno");
  assert.equal(loaded.nodeCount, 2);
  assert.deepEqual(loaded.history().map((m) => (m.content[0] as { text: string }).text), ["ciao", "di nuovo"]);
  assert.equal(readSessionRecords(sessionLogFile(base, "s-uno"), "memory").corrupt, 1);
  assert.equal(listSessions(base).length, 1);
});

test("file unico: una riga di cronologia corrotta resta un errore", () => {
  const base = dir();
  writeFileSync(join(base, "rotta.jsonl"), '{"id":"x","parentId":null,"message":\n');
  assert.throws(() => Session.load(base, "rotta"));
});

test("listSessions ignora i sidecar del vecchio layout e i file senza cronologia", () => {
  const base = dir();
  Session.create(base, "vera").append(user("obiettivo"));
  writeFileSync(join(base, "vera.memory.events.jsonl"), '{"id":"E1","type":"x"}\n');
  writeFileSync(join(base, "vera.rooms.jsonl"), '{"room":"R1"}\n');
  appendSessionRecords(base, "kw-solo-memoria", [{ type: "memory", data: { id: "E1" } }]);
  assert.deepEqual(listSessions(base).map((s) => s.id), ["vera"]);
});

test("lettura incrementale: solo le righe nuove, firma stabile sui messaggi", () => {
  const base = dir();
  const file = sessionLogFile(base, "s-inc");
  const session = Session.create(base, "s-inc");
  appendSessionRecords(base, "s-inc", [{ type: "usage", data: { n: 1 } }]);
  const first = sessionRecordsSignature(file, ["usage"]);
  session.append(user("messaggio che non cambia la firma"));
  assert.equal(sessionRecordsSignature(file, ["usage"]), first);
  appendSessionRecords(base, "s-inc", [{ type: "usage", data: { n: 2 } }]);
  assert.notEqual(sessionRecordsSignature(file, ["usage"]), first);
  assert.deepEqual(readSessionRecords<{ n: number }>(file, "usage").records.map((r) => r.data.n), [1, 2]);
  const before = readSessionRecords(file, "usage").generation;
  writeFileSync(file, '{"type":"usage","data":{"n":3}}\n');
  const after = readSessionRecords<{ n: number }>(file, "usage");
  assert.notEqual(after.generation, before);
  assert.deepEqual(after.records.map((r) => r.data.n), [3]);
});

test("cartella dati: una sola <id>/ accanto al file, validata come l'id", () => {
  const base = dir();
  assert.equal(sessionDataDir(base, "s-x"), join(base, "s-x"));
  assert.throws(() => sessionDataDir(base, "../fuori"));
});

test("usage: legge il vecchio usage/<id>.jsonl insieme alle righe nuove, senza duplicati", () => {
  const base = dir();
  const record = (id: string) => ({ id, sessionId: "s-u", model: "m/x", providerId: "m", at: 1, usage: { inputTokens: 1, outputTokens: 1 } });
  mkdirSync(join(base, "usage"));
  writeFileSync(join(base, "usage", "s-u.jsonl"), JSON.stringify(record("a")) + "\n" + JSON.stringify(record("b")) + "\n");
  assert.equal(saveSessionUsage(base, "s-u", record("b")), true);
  assert.equal(saveSessionUsage(base, "s-u", record("c")), true);
  const saved = readSessionUsage(base, "s-u");
  assert.deepEqual(saved.records.map((r) => r.id).sort(), ["a", "b", "c"]);
  assert.equal(saved.incomplete, false);
});

test("migrazione di un sidecar: righe legacy + marcatore, originale rimosso, ripetibile", () => {
  const base = dir();
  const legacy = join(base, "s-m.memory.events.jsonl");
  writeFileSync(legacy, '{"id":"E1"}\n{"id":"E2"}\n');
  const convert = (raw: string) => parseJsonLines(raw).map((data) => ({ type: "memory" as const, data }));
  const dry = migrateLegacyFile(base, "s-m", "memory", legacy, convert, { dryRun: true });
  assert.deepEqual(dry, { migrated: true, records: 2, bytes: 24 });
  assert.ok(existsSync(legacy));
  migrateLegacyFile(base, "s-m", "memory", legacy, convert, { remove: () => {} });
  migrateLegacyFile(base, "s-m", "memory", legacy, convert);
  assert.equal(existsSync(legacy), false);
  const rows = readFileSync(sessionLogFile(base, "s-m"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.type), ["memory", "memory", "migration"]);
  assert.ok(rows.slice(0, 2).every((r) => r.legacy === true));
});

test("output dei tool: <id>/tool-outputs, la vecchia tool-outputs/<id> viene spostata intera", async () => {
  const { ToolOutputStore } = await import("../src/core/tool-result-store.js");
  const base = dir();
  const legacy = join(base, "tool-outputs", "s-old");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(join(legacy, "tr1.txt"), "output storico");
  writeFileSync(join(legacy, "index.json"), JSON.stringify({ version: 1, nextSeq: 2, entries: { c1: { id: "tr1", callId: "c1", name: "read_file", chars: 14, at: 1 } } }));
  const store = ToolOutputStore.open(base, "s-old");
  assert.equal(store.text("tr1"), "output storico");
  assert.equal(existsSync(join(base, "tool-outputs")), false, "la cartella di categoria vuota sparisce");
  assert.ok(existsSync(join(base, "s-old", "tool-outputs", "index.json")));
  const next = store.put("c2", "bash", "nuovo");
  assert.equal(next?.id, "tr2");
  const odd = ToolOutputStore.open(base, "scope con spazi");
  odd.put("c1", "bash", "x");
  assert.ok(existsSync(join(base, "tool-outputs", "scope_con_spazi", "tr1.txt")));
});

test("memoria: il vecchio .memory.events.jsonl si legge e alla prima scrittura entra nel file unico", async () => {
  const { MemoryStore } = await import("../src/gobidgroup/memory-store.js");
  const base = dir();
  const legacy = join(base, "s-mem.memory.events.jsonl");
  const old = (id: string, subject: string) => ({ id, type: "note.added", domain: "notes", subject, summary: subject, body: "", terms: [], links: [], payload: {}, createdAt: 1 });
  writeFileSync(legacy, JSON.stringify(old("E1", "vecchio-uno")) + "\n" + JSON.stringify(old("E2", "vecchio-due")) + "\n");
  assert.deepEqual(MemoryStore.open(base, "s-mem").all().map((e) => e.subject), ["vecchio-uno", "vecchio-due"]);
  assert.ok(existsSync(legacy));
  const ev = MemoryStore.open(base, "s-mem").append({ type: "note.added", domain: "notes", subject: "nuovo", summary: "nuovo" });
  assert.equal(ev.id, "E3");
  assert.equal(existsSync(legacy), false);
  assert.deepEqual(MemoryStore.open(base, "s-mem").all().map((e) => e.id), ["E1", "E2", "E3"]);
});

test("stanze: vecchio .rooms.jsonl e allegati restano leggibili, rollup scritto come delta", async () => {
  const { RoomMemory, formatRoomRecord } = await import("../src/gobidgroup/room-memory.js");
  const base = dir();
  const image = { type: "image" as const, data: "YWJj", mime: "image/png" };
  const seed = formatRoomRecord("R1", [{ role: "user", content: [{ type: "text", text: "schermata login" }, image] }], 1);
  const attachment = seed.attachments![0]!.id;
  writeFileSync(join(base, "s-r.rooms.jsonl"), JSON.stringify(seed) + "\n");
  mkdirSync(join(base, "s-r.rooms.jsonl.attachments"));
  writeFileSync(join(base, "s-r.rooms.jsonl.attachments", `${attachment}.json`), JSON.stringify(image));
  const mem = RoomMemory.open(base, "s-r", 2);
  assert.equal(mem.count(), 1);
  assert.deepEqual(mem.attachmentMedia(["R1"]), [image]);
  assert.ok(existsSync(join(base, "s-r", "attachments", `${attachment}.json`)));
  for (let i = 2; i <= 6; i++) mem.append(formatRoomRecord(`R${i}`, [user(`passo ${i} sul login`)], i));
  assert.equal(existsSync(join(base, "s-r.rooms.jsonl")), false, "migrato alla prima scrittura");
  assert.ok(mem.rollup(10));
  const reopened = RoomMemory.open(base, "s-r", 2);
  assert.deepEqual(reopened.all().map((r) => [r.room, r.parent]), mem.all().map((r) => [r.room, r.parent]));
  const rows = readFileSync(sessionLogFile(base, "s-r"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { type: string; data: unknown });
  const batches = rows.filter((r) => r.type === "rooms");
  assert.equal(batches.length, 1);
  assert.ok((batches[0]!.data as unknown[]).length < mem.all().length);
});
