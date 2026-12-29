import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeCandidate, type ContextCandidate } from "../src/gobidgroup/context-candidate.js";
import { candidateFromRoom, candidatesFromCastle } from "../src/gobidgroup/candidate-collector.js";
import { openTalosMem } from "../src/gobidgroup/talosmem-store.js";
import { talosRecall, type TalosRecallOptions } from "../src/gobidgroup/talosmem-recall.js";

const NOW = Date.UTC(2026, 10, 4);

const node = (id: string, summary: string, links: readonly string[] = []): ContextCandidate =>
  normalizeCandidate({ id, kind: "note", subject: id, summary, links, createdAt: NOW });

function recall(pool: readonly ContextCandidate[], query: string, opts: TalosRecallOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "talosmem-propagation-"));
  const mem = openTalosMem(join(dir, "m.talosmem"), { days: 0 })!;
  try {
    mem.sync(pool, "f");
    return talosRecall(mem.model, query, { limit: 8, ...opts }).results;
  } finally { mem.close(); rmSync(dir, { recursive: true, force: true }); }
}

const ids = (results: ReturnType<typeof recall>) => results.map((item) => item.candidate.id);

test("propagazione: due ricordi che toccano lo stesso file si richiamano anche se il file non e' un nodo", () => {
  const pool = [node("R1", "scadenza sessione utente", ["src/auth.ts"]), node("R2", "refactoring generale", ["src/auth.ts"]), node("R3", "colori tema", ["src/theme.ts"])];
  const found = recall(pool, "scadenza sessione");
  assert.deepEqual(ids(found), ["R1", "R2"]);
  assert.equal(found[1]!.viaLink, true);
});

test("propagazione: un ponte condiviso da pochi pesa piu' di uno condiviso da molti", () => {
  const crowd = Array.from({ length: 30 }, (_, i) => node(`C${i}`, `attivita numero${i}`, ["package.json"]));
  const pool = [node("R1", "scadenza sessione", ["package.json", "src/auth.ts"]), node("Z9", "altro lavoro", ["src/auth.ts"]), ...crowd];
  assert.equal(ids(recall(pool, "scadenza sessione"))[1], "Z9");
});

test("propagazione: le prove portano ai nodi collegati ma non compaiono nei risultati", () => {
  const pool = [node("src/a.ts", "file primo"), node("src/b.ts", "file secondo"), node("commit:1", "corregge il login lento", ["src/b.ts"])];
  const evidence = (id: string) => id.startsWith("commit:");
  assert.deepEqual(ids(recall(pool, "login lento", { evidence })), ["src/b.ts"]);
  assert.ok(ids(recall(pool, "login lento")).includes("commit:1"));
});

test("propagazione: un risultato per gruppo, poi i ripetuti; chi contiene tutte le parole resta in testa", () => {
  const symbols = Array.from({ length: 6 }, (_, i) => node(`src/a.ts#s${i}`, `pagina ${"pagina ".repeat(3)}`));
  const pool = [...symbols, node("src/b.ts#uno", "pagina altra"), node("src/c.ts#due", "pagina terza voce lunga"), node("src/a.ts#esatto", "pagina iniziale")];
  const groupOf = (id: string) => id.split("#")[0]!;
  const varied = ids(recall(pool, "pagina iniziale", { groupOf, limit: 4 }));
  assert.equal(varied[0], "src/a.ts#esatto");
  assert.deepEqual(new Set(varied.slice(0, 3).map(groupOf)), new Set(["src/a.ts", "src/b.ts", "src/c.ts"]));
  assert.equal(varied.length, 4);
});

test("propagazione: i punteggi non crescono mai scendendo la lista", () => {
  const hub = node("H", "deploy", Array.from({ length: 10 }, (_, i) => `S${i}`));
  const pool = [hub, ...Array.from({ length: 10 }, (_, i) => node(`S${i}`, `deploy passo ${i}`, ["H"])), node("L", "deploy kestrel")];
  const scores = recall(pool, "deploy kestrel").map((item) => item.retrievalScore);
  assert.ok(scores.length > 2);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
});

test("propagazione: una query senza parole note non trova niente", () => {
  assert.deepEqual(recall([node("A", "porta database")], "zzqx"), []);
});

test("propagazione: le stanze portano i file toccati e i passi il loro piano", () => {
  const room = candidateFromRoom({ room: "r1", level: 0, title: "login", terms: [], body: "@file[1]: src/auth.ts", children: [], parent: null, createdAt: NOW }, "s");
  assert.deepEqual(room.links, ["src/auth.ts"]);
  const tasks = candidatesFromCastle({ slug: "api", title: "API", tasks: [{ id: "T1", title: "validare", status: "pending" }, { id: "T2", title: "zefiro", status: "pending" }] } as never, "s");
  assert.ok(ids(recall(tasks, "validare")).includes("api/T2"));
});

test("ricerca: le parole esatte si trovano senza rileggere i ricordi, anche in quelli aggiunti o cambiati dopo", () => {
  const dir = mkdtempSync(join(tmpdir(), "talosmem-exact-"));
  const mem = openTalosMem(join(dir, "m.talosmem"), { days: 0 })!;
  try {
    const pool = Array.from({ length: 40 }, (_, i) => node(`N${i}`, i === 7 ? "faro lontano sulla costa atlantica" : `faro ${"faro ".repeat(4)}numero${i}`));
    mem.sync(pool, "a");
    const model = mem.model, read = model.termsOf.bind(model);
    let reads = 0;
    model.termsOf = (n) => { reads++; return read(n); };
    assert.equal(ids(talosRecall(model, "faro atlantica").results)[0], "N7");
    assert.equal(reads, 0);
    const later = [...pool.map((item) => item.id === "N7" ? node("N7", "faro spento") : item), node("Z1", "faro nuovo sulla riva atlantica")];
    mem.sync(later, "b");
    const found = ids(talosRecall(mem.model, "faro atlantica").results);
    assert.equal(found[0], "Z1");
    assert.equal(new Set(found).size, found.length);
  } finally { mem.close(); rmSync(dir, { recursive: true, force: true }); }
});
