import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  detectContractChanges,
  extractImpacts,
  promoteContractChanges,
  contractToRoomRecord,
  ContractStore,
} from "../src/gobidgroup/contract-memory.js";
import type { Message } from "../src/core/types.js";


test("detect: rinomina (IT) 'rinominato X in Y'", () => {
  const hits = detectContractChanges("Ho rinominato la funzione parseConfig in loadConfig.", "user");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.symbol, "parseConfig");
  assert.equal(hits[0]!.after, "loadConfig");
  assert.equal(hits[0]!.kind, "rename");
});

test("detect: rename (EN) 'renamed X to Y'", () => {
  const hits = detectContractChanges("We renamed fetchUser to getUser across the codebase.", "assistant");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.symbol, "fetchUser");
  assert.equal(hits[0]!.after, "getUser");
  assert.equal(hits[0]!.kind, "rename");
});

test("detect: rimozione parametro (IT) 'rimosso il parametro foo da bar'", () => {
  const hits = detectContractChanges("Rimosso il parametro legacy da renderPage.", "user");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.symbol, "renderPage");
  assert.equal(hits[0]!.before, "legacy");
  assert.equal(hits[0]!.kind, "remove");
});

test("detect: aggiunta parametro (EN) 'added param x to y'", () => {
  const hits = detectContractChanges("Added the param timeout to httpGet.", "assistant");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.symbol, "httpGet");
  assert.equal(hits[0]!.after, "timeout");
  assert.equal(hits[0]!.kind, "add");
});

test("detect: cambio firma (IT) 'cambiato la firma di X da A a B'", () => {
  const hits = detectContractChanges("Cambiato la firma di compile da (s) a (s, opts).", "user");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.symbol, "compile");
  assert.match(hits[0]!.before, /\(s\)/);
  assert.match(hits[0]!.after, /opts/);
  assert.equal(hits[0]!.kind, "signature");
});

test("detect: cambio firma (EN) 'changed the signature of X from A to B'", () => {
  const hits = detectContractChanges("Changed the signature of save from (data) to (data, flush).", "assistant");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.symbol, "save");
  assert.equal(hits[0]!.kind, "signature");
});

test("detect: frase non contrattuale -> nessun match", () => {
  const hits = detectContractChanges("Il modulo e' lungo e contiene molte funzioni utili.", "user");
  assert.equal(hits.length, 0);
});

test("detect: deduplica stesso simbolo+kind nello stesso testo", () => {
  const hits = detectContractChanges("Rinominato a in b. Ho rinominato a in b di nuovo.", "user");
  assert.equal(hits.length, 1);
});


test("extractImpacts: callsite, test e docs separati da virgola/e", () => {
  const text =
    "Callsite: src/a.ts, src/b.ts e src/c.ts. " +
    "Test richiesti: a.test.ts, b.test.ts. " +
    "Docs da aggiornare: README.md, docs/api.md.";
  const imp = extractImpacts(text);
  assert.deepEqual(imp.callsites, ["src/a.ts", "src/b.ts", "src/c.ts"]);
  assert.deepEqual(imp.testsRequired, ["a.test.ts", "b.test.ts"]);
  assert.deepEqual(imp.docsToUpdate, ["README.md", "docs/api.md"]);
});


test("promote: produce eventi contract.changed con dominio, id, task, callsite", () => {
  const messages: Message[] = [
    {
      role: "user",
      content: [
        {
          type: "text",
          text:
            "Ho rinominato la funzione parseConfig in loadConfig. " +
            "Callsite: src/boot.ts, src/cli.ts. Test richiesti: boot.test.ts. Docs: README.md.",
        },
      ],
    },
  ];
  const events = promoteContractChanges(messages, { task: "master/T03", now: 12345, startNum: 1 });
  assert.equal(events.length, 1);
  const ev = events[0]!;
  assert.equal(ev.type, "contract.changed");
  assert.equal(ev.domain, "contracts");
  assert.equal(ev.id, "CT1");
  assert.equal(ev.symbol, "parseConfig");
  assert.equal(ev.after, "loadConfig");
  assert.equal(ev.kind, "rename");
  assert.equal(ev.task, "master/T03");
  assert.equal(ev.createdAt, 12345);
  assert.equal(ev.source, "user");
  assert.deepEqual(ev.callsites, ["src/boot.ts", "src/cli.ts"]);
  assert.deepEqual(ev.testsRequired, ["boot.test.ts"]);
  assert.deepEqual(ev.docsToUpdate, ["README.md"]);
});

test("promote: namespace nei id (vassallo/castello)", () => {
  const messages: Message[] = [
    { role: "user", content: [{ type: "text", text: "Rinominato a in b." }] },
  ];
  const events = promoteContractChanges(messages, { ns: "api", now: 1, startNum: 1 });
  assert.equal(events[0]!.id, "api-CT1");
});


test("contractToRoomRecord: notazione Danilov con callsite/test/docs e termini", () => {
  const events = promoteContractChanges(
    [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "Ho rinominato getUser in fetchUser. Callsite: src/x.ts, src/y.ts.",
          },
        ],
      },
    ],
    { task: "master/T01", now: 100, startNum: 1 },
  );
  const rec = contractToRoomRecord(events[0]!);
  assert.equal(rec.room, "CT1");
  assert.equal(rec.level, 0);
  assert.match(rec.body, /contract.changed/);
  assert.match(rec.body, /@symbol\[CT1\]/);
  assert.match(rec.body, /@callsites\[CT1\]/);
  assert.match(rec.body, /src\/x\.ts/);
  assert.match(rec.body, /@testsRequired\[CT1\]/);
  assert.match(rec.body, /@docsToUpdate\[CT1\]/);
  assert.ok(rec.terms.includes("contract"));
  assert.ok(rec.terms.includes("callsite"));
});


test("ContractStore: append, persistenza e ricerca per dominio contracts", () => {
  const dir = mkdtempSync(join(tmpdir(), "contract-"));
  const store = ContractStore.open(dir, "sess1");
  assert.equal(store.count(), 0);
  assert.equal(store.nextNum(), 1);

  const events = promoteContractChanges(
    [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "Cambiato la firma di renderTemplate da (ctx) a (ctx, opts). Callsite: src/view.ts.",
          },
        ],
      },
    ],
    { task: "master/T02", now: 5, startNum: store.nextNum() },
  );
  const written = store.appendAll(events);
  assert.equal(written.length, 1);

  const reopened = ContractStore.open(dir, "sess1");
  assert.equal(reopened.count(), 1);
  assert.equal(reopened.nextNum(), 2);

  const hits = reopened.search("renderTemplate");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.event.symbol, "renderTemplate");
  assert.deepEqual(hits[0]!.event.callsites, ["src/view.ts"]);

  assert.equal(reopened.byTask("master/T02").length, 1);
  assert.equal(reopened.bySymbol("renderTemplate").length, 1);
});

test("ContractStore: append idempotente sull'id (no duplicati)", () => {
  const dir = mkdtempSync(join(tmpdir(), "contract-"));
  const store = ContractStore.open(dir, "sess2");
  const ev = promoteContractChanges(
    [{ role: "user", content: [{ type: "text", text: "Rinominato foo in bar." }] }],
    { now: 1, startNum: 1 },
  )[0]!;
  assert.equal(store.append(ev), true);
  assert.equal(store.append(ev), false);
  assert.equal(store.count(), 1);
});

test("ContractStore: indexBlock elenca i contratti col conteggio callsite", () => {
  const dir = mkdtempSync(join(tmpdir(), "contract-"));
  const store = ContractStore.open(dir, "sess3");
  store.appendAll(
    promoteContractChanges(
      [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Ho rinominato login in signIn. Callsite: src/auth.ts, src/ui.ts.",
            },
          ],
        },
      ],
      { task: "master/T04", now: 1, startNum: 1 },
    ),
  );
  const block = store.indexBlock();
  assert.match(block, /INDICE_CONTRATTI/);
  assert.match(block, /dominio contracts/);
  assert.match(block, /task=master\/T04/);
  assert.match(block, /callsite=2/);
});

test("ContractStore: search ritorna per callsite (prevenzione dimenticanze)", () => {
  const dir = mkdtempSync(join(tmpdir(), "contract-"));
  const store = ContractStore.open(dir, "sess4");
  store.appendAll(
    promoteContractChanges(
      [
        {
          role: "user",
          content: [{ type: "text", text: "Rinominato encode in serialize. Callsite: src/proto.ts." }],
        },
      ],
      { now: 1, startNum: 1 },
    ),
  );
  const hits = store.search("src/proto.ts");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.event.symbol, "encode");
});
