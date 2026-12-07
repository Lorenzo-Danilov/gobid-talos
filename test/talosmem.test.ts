import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import { ContextSearchIndex } from "../src/gobidgroup/context-search-index.js";
import { openTalosMem, type TalosMem, type TalosMemOptions } from "../src/gobidgroup/talosmem-store.js";
import { talosRecall, talosTopics } from "../src/gobidgroup/talosmem-recall.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 4);

function topic(name: string, detail: string, prefix: string, createdAt = NOW): ContextCandidate[] {
  const root = normalizeCandidate({
    id: `${prefix}/T1`, kind: "task", subject: `${name} :: board`, createdAt,
    summary: `${name} serve per vedere i task del team`, terms: name.split(" "), links: [`${prefix}/T1/S1`],
  });
  const step = normalizeCandidate({
    id: `${prefix}/T1/S1`, kind: "task", subject: `${name} :: dettaglio`, createdAt,
    summary: detail, terms: detail.split(" "), links: [root.id],
  });
  return [root, step];
}

const POOL = [...topic("task project", "porta database 5433", "A"), ...topic("olympus sprint", "porta database 5444", "B")];

function withFile(fn: (path: string, open: (opts?: TalosMemOptions) => TalosMem) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "talosmem-test-"));
  const path = join(dir, "memoria.talosmem");
  const handles: TalosMem[] = [];
  const open = (opts: TalosMemOptions = {}) => {
    const mem = openTalosMem(path, { days: 30, maxBytes: 64 * 1_048_576, now: () => NOW, ...opts })!;
    handles.push(mem);
    return mem;
  };
  try { fn(path, open); } finally { for (const mem of handles) mem.close(); rmSync(dir, { recursive: true, force: true }); }
}

const ids = (mem: TalosMem, query: string, limit = 5) => talosRecall(mem.model, query, { limit }).results.map((item) => item.candidate.id);

test("talosmem: chiave, riapertura e recall che segue il grafo", () => withFile((path, open) => {
  const mem = open();
  assert.equal(mem.sync(POOL, "firma-1", new ContextSearchIndex(POOL)).frame, "key");
  mem.close();
  assert.equal(readFileSync(path).subarray(0, 8).toString("latin1"), "TALOSMEM");
  const again = open();
  assert.equal(again.count(), 4);
  assert.equal(again.signature(), "firma-1");
  assert.equal(again.sync(POOL, "firma-1").frame, "none");
  const found = ids(again, "task project porta database", 3);
  assert.ok(found.includes("A/T1/S1"), "il passo arriva dal grafo");
  const other = found.indexOf("B/T1/S1");
  assert.ok(other < 0 || found.indexOf("A/T1/S1") < other);
  assert.equal(talosTopics(again.model, "task project")[0]?.label.startsWith("task project"), true);
}));

test("talosmem: delta nel cluster giusto, parola rara e riapplicazione all'apertura", () => withFile((_, open) => {
  const mem = open();
  mem.sync(POOL, "f1", new ContextSearchIndex(POOL));
  const extra = normalizeCandidate({ id: "A/T1/S2", kind: "task", subject: "task project :: dettaglio", summary: "chiave zebrastrada ruotata", terms: ["zebrastrada"], links: ["A/T1"], createdAt: NOW });
  const result = mem.sync([...POOL, extra], "f2");
  assert.equal(result.frame, "delta");
  assert.equal(result.added, 1);
  assert.equal(ids(mem, "zebrastrada", 3)[0], "A/T1/S2");
  const clusterOf = (m: TalosMem, id: string) => m.model.cluster(m.model.nodeOf(id)!);
  assert.equal(clusterOf(mem, "A/T1/S2"), clusterOf(mem, "A/T1"), "il link porta nel cluster del task");
  mem.close();
  const again = open();
  assert.equal(again.count(), 5);
  assert.equal(again.signature(), "f2");
  assert.equal(ids(again, "zebrastrada", 3)[0], "A/T1/S2");
  assert.equal(clusterOf(again, "A/T1/S2"), clusterOf(again, "A/T1"));
}));

test("talosmem: una modifica sostituisce il testo vecchio, una rimozione toglie archi e cluster", () => withFile((_, open) => {
  const mem = open();
  mem.sync(POOL, "f1", new ContextSearchIndex(POOL));
  const changed = POOL.map((c) => c.id === "B/T1/S1" ? { ...c, summary: "pipeline rollback", terms: ["pipeline", "rollback"] } : c);
  assert.equal(mem.sync(changed, "f2").changed, 1);
  assert.ok(!ids(mem, "5444").includes("B/T1/S1"), "il testo vecchio non si trova piu'");
  assert.equal(ids(mem, "rollback")[0], "B/T1/S1");
  const clustersBefore = mem.model.clusterCount;
  assert.equal(mem.sync(changed.filter((c) => !c.id.startsWith("B/")), "f3").removed, 2);
  assert.equal(mem.count(), 2);
  assert.equal(mem.model.clusterCount, clustersBefore - 1);
  const a = mem.model.nodeOf("A/T1")!;
  assert.ok(mem.model.neighbors(a).every(([n]) => mem.model.live(n)));
}));

test("talosmem: un link verso un id che arriva dopo diventa un arco", () => withFile((_, open) => {
  const mem = open();
  const parent = normalizeCandidate({ id: "D1", kind: "decision", subject: "login", summary: "usare pkce per il login", terms: ["pkce"], links: ["F9"], createdAt: NOW });
  const filler = Array.from({ length: 40 }, (_, i) => normalizeCandidate({ id: `N${i}`, kind: "note", subject: `nota ${i}`, summary: `riempitivo ${i}`, createdAt: NOW }));
  mem.sync([parent, ...filler], "f1", new ContextSearchIndex([parent, ...filler]));
  const child = normalizeCandidate({ id: "F9", kind: "file", subject: "src/auth/callback.ts", summary: "gestore callback", terms: ["callback"], createdAt: NOW });
  assert.equal(mem.sync([parent, ...filler, child], "f2").frame, "delta");
  assert.deepEqual(ids(mem, "pkce").slice(0, 2), ["D1", "F9"]);
  assert.equal(mem.model.pending.size, 0);
}));

test("talosmem: una coda interrotta si tronca e il file resta leggibile", () => withFile((path, open) => {
  const mem = open();
  mem.sync(POOL, "f1", new ContextSearchIndex(POOL));
  mem.close();
  const good = statSync(path).size;
  appendFileSync(path, Buffer.from("FRAM\u0002\u0000\u0000\u0000ÿ\u0000\u0000\u0000mezzo", "latin1"));
  const again = open();
  assert.equal(again.count(), 4);
  assert.equal(statSync(path).size, good);
  again.close();
  writeFileSync(path, "non e' un talosmem");
  const fresh = open();
  assert.equal(fresh.count(), 0, "file estraneo: si riparte vuoti");
}));

test("talosmem: dopo troppi cambi si compatta in un chiave nuovo", () => withFile((_, open) => {
  const mem = open();
  const pool = Array.from({ length: 200 }, (_, i) => normalizeCandidate({ id: `N${i}`, kind: "note", subject: `nota ${i % 20}`, summary: `testo ${i} gruppo${i % 20}`, createdAt: NOW }));
  mem.sync(pool, "f1", new ContextSearchIndex(pool));
  let frames = 0;
  let current = pool;
  for (let round = 0; round < 6; round++) {
    current = current.map((c, i) => i % 10 === round ? { ...c, summary: `${c.summary} giro${round}` } : c);
    if (mem.sync(current, `f${round + 2}`).frame === "key") frames++;
  }
  assert.ok(frames >= 1, "i delta accumulati portano a una compattazione");
  assert.equal(mem.count(), 200);
  assert.equal(ids(mem, "giro5", 30).length, 20);
}));

test("talosmem: la pulizia toglie i vecchi mai richiamati, tiene decisioni e usati, non li fa rientrare", () => withFile((_, open) => {
  const old = NOW - 40 * DAY;
  const stale = normalizeCandidate({ id: "V1", kind: "note", subject: "vecchio", summary: "porta legacy 8080", createdAt: old });
  const used = normalizeCandidate({ id: "V2", kind: "note", subject: "usato", summary: "porta richiamata 9090", createdAt: old });
  const decision = normalizeCandidate({ id: "V3", kind: "decision", subject: "scelta", summary: "porta decisa 7070", createdAt: old });
  const pool = [stale, used, decision, ...POOL];
  let clock = old + DAY;
  const mem = open({ now: () => clock });
  mem.sync(pool, "f1", new ContextSearchIndex(pool));
  clock = NOW - 5 * DAY;
  mem.touch(["V2"]);
  clock = NOW;
  const result = mem.sync(pool, "f1");
  assert.equal(result.frame, "key");
  assert.equal(result.pruned, 1);
  assert.equal(mem.model.nodeOf("V1"), undefined);
  assert.ok(mem.model.nodeOf("V2") !== undefined && mem.model.nodeOf("V3") !== undefined);
  assert.equal(mem.sync(pool, "f2").added, 0, "l'orizzonte non fa rientrare il nodo tolto");
  assert.equal(mem.model.nodeOf("V1"), undefined);
}));

test("talosmem: sopra il tetto escono i meno usati e il file torna sotto", () => withFile((path, open) => {
  const pool = Array.from({ length: 600 }, (_, i) => normalizeCandidate({
    id: `N${i}`, kind: "note", subject: `nota ${i % 30}`, createdAt: NOW - (600 - i) * 60_000,
    summary: `testo lungo numero ${i} ${"parola".repeat(20)} gruppo${i % 30} ${"x".repeat(400)}`,
  }));
  const mem = open({ maxBytes: 200_000 });
  const result = mem.sync(pool, "f1", new ContextSearchIndex(pool));
  assert.ok(result.pruned > 0);
  assert.ok(statSync(path).size <= 200_000, `file ${statSync(path).size} byte`);
  assert.ok(mem.model.nodeOf("N599") !== undefined, "i piu' recenti restano");
  assert.equal(mem.model.nodeOf("N0"), undefined, "i piu' vecchi escono");
}));

test("talosmem: un secondo processo non apre un file gia' in scrittura", () => withFile((path, open) => {
  open();
  writeFileSync(`${path}.lock`, String(process.ppid));
  assert.equal(openTalosMem(path), undefined);
  writeFileSync(`${path}.lock`, "999999999");
  const stale = openTalosMem(path);
  assert.ok(stale, "un lock di un processo morto si riprende");
  stale.close();
  assert.equal(existsSync(`${path}.lock`), false);
}));

test("talosmem: modalita' ibrida, la RAM resta sotto il tetto e il recall legge dal disco", () => withFile((path, open) => {
  const pool = Array.from({ length: 800 }, (_, i) => normalizeCandidate({
    id: `N${i}`, kind: "note", subject: `nota ${i % 40}`, createdAt: NOW - (800 - i) * 60_000,
    summary: `testo numero ${i} gruppo${i % 40} parola${i} ${"y".repeat(600)}`,
  }));
  const mem = open();
  mem.sync(pool, "f1", new ContextSearchIndex(pool));
  mem.close();
  const ram = 256 * 1024;
  const again = open({ ramBytes: ram });
  assert.ok(statSync(path).size > ram * 2, `file ${statSync(path).size} byte`);
  assert.ok(again.model.residentBytes <= ram + 64 * 1024, `in RAM ${again.model.residentBytes} byte`);
  for (const i of [3, 399, 777]) assert.equal(ids(again, `parola${i}`, 3)[0], `N${i}`);
  assert.ok(again.model.residentBytes <= ram + 64 * 1024, "dopo le query la cache non sfora");
}));

test("talosmem: un argomento nuovo nel delta resta insieme anche se i passi arrivano prima del task", () => withFile((_, open) => {
  const details = ["porta database postgres", "login token scadenza", "deploy pipeline rollback", "cache redis invalidazione", "email notifica coda"];
  const old = Array.from({ length: 30 }, (_, i) => topic(`vecchio${i} argomento`, details[i % details.length]!, `O${i}`)).flat();
  const mem = open();
  mem.sync(old, "f1", new ContextSearchIndex(old));
  const [root, step] = topic("zefiro nuovo", "porta database postgres", "Z");
  const second = normalizeCandidate({ ...step!, id: "Z/T1/S2", summary: "porta database replica", terms: ["porta", "database", "replica"] });
  const task = { ...root!, links: ["Z/T1/S1", "Z/T1/S2"] };
  assert.equal(mem.sync([...old, step!, second, task], "f2").frame, "delta");
  const clusterOf = (id: string) => mem.model.cluster(mem.model.nodeOf(id)!);
  assert.equal(clusterOf("Z/T1/S1"), clusterOf("Z/T1"), "il passo segue il suo task");
  const members = mem.model.members(clusterOf("Z/T1")).map((n) => mem.model.candidate(n).id);
  assert.deepEqual(members.sort(), ["Z/T1", "Z/T1/S1", "Z/T1/S2"], "non in un cluster estraneo con le stesse parole comuni");
  assert.ok(ids(mem, "zefiro nuovo porta database").includes("Z/T1/S1"));
}));

test("talosmem: il primo match lessicale resta fra i primi 5 anche contro nodi con lessico e grafo", () => withFile((_, open) => {
  const steps = Array.from({ length: 12 }, (_, i) => normalizeCandidate({ id: `H/T1/S${i}`, kind: "task", subject: "hub :: passo", summary: `deploy passo ${i}`, links: ["H/T1"], createdAt: NOW }));
  const hub = normalizeCandidate({ id: "H/T1", kind: "task", subject: "hub :: board", summary: "deploy passo hub", links: steps.map((s) => s.id), createdAt: NOW });
  const lone = normalizeCandidate({ id: "L1", kind: "note", subject: "solitario", summary: "deploy kestrel", createdAt: NOW });
  const pool = [hub, ...steps, lone];
  const mem = open();
  mem.sync(pool, "f1", new ContextSearchIndex(pool));
  assert.ok(ids(mem, "deploy kestrel passo").slice(0, 5).includes("L1"));
}));

test("talosmem: una memoria ripresa dopo mesi non si svuota, l'eta' conta dall'ultima attivita'", () => withFile((_, open) => {
  const old = NOW - 200 * DAY;
  const pool = [
    normalizeCandidate({ id: "R1", kind: "note", subject: "vecchio", summary: "needle_zebra_728", createdAt: old - 40 * DAY }),
    normalizeCandidate({ id: "R2", kind: "note", subject: "recente", summary: "porta 9090", createdAt: old }),
  ];
  const mem = open();
  const result = mem.sync(pool, "f1", new ContextSearchIndex(pool));
  assert.equal(result.pruned, 1, "R1 e' di 40 giorni prima dell'ultima attivita'");
  assert.equal(ids(mem, "porta 9090")[0], "R2", "la memoria ferma da 200 giorni resta interrogabile");
}));

test("talosmem: un candidato senza data entra se non e' mai stato tolto niente", () => withFile((_, open) => {
  const pool = [normalizeCandidate({ id: "api/T01", kind: "task", subject: "API", summary: "PARENT-TASK-728 validate", createdAt: 0 })];
  const mem = open();
  assert.equal(mem.sync(pool, "f1", new ContextSearchIndex(pool)).frame, "key");
  assert.equal(ids(mem, "PARENT-TASK-728")[0], "api/T01");
}));
