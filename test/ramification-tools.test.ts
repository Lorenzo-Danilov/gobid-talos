import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RamificationStore } from "../src/gobidgroup/ramification-store.js";
import { addBranch, addNode } from "../src/gobidgroup/ramification.js";
import { builtinTools } from "../src/tools/builtin.js";
import type { Tool, ToolContext } from "../src/core/types.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "ram-"));
}

function tool(name: string): Tool {
  const found = builtinTools.find((t) => t.name === name);
  assert.ok(found, `tool ${name} non registrato`);
  return found;
}

function ctx(dir: string, over: Partial<ToolContext> = {}): ToolContext {
  return {
    cwd: dir,
    signal: new AbortController().signal,
    confirm: async () => true,
    sessionId: "sess-1",
    sessionDir: dir,
    ...over,
  } as ToolContext;
}

async function run(name: string, input: Record<string, unknown>, context: ToolContext): Promise<string> {
  const esito = await tool(name).handler(input, context);
  return typeof esito === "string" ? esito : JSON.stringify(esito);
}

test("i tool della ramificazione sono registrati nel catalogo", () => {
  const attesi = [
    "ram_plan", "ram_status", "ram_take", "ram_submit", "ram_ask",
    "ram_judge", "ram_propose", "ram_decide", "ram_tell", "ram_hear",
  ];
  for (const nome of attesi) {
    const t = builtinTools.find((x) => x.name === nome);
    assert.ok(t, `${nome} manca dal catalogo`);
    assert.ok((t as { inputSchema?: unknown }).inputSchema, `${nome} senza inputSchema`);
  }
});

test("il piano sopravvive alla sessione: si salva e si riapre", () => {
  const dir = tmp();
  try {
    const primo = RamificationStore.open(dir, "conv-1");
    assert.equal(primo.has(), false);
    const creato = primo.create({ goal: "primo cliente pagante", founders: ["lorenzo"], at: 1000 });
    assert.equal(creato.ok, true);
    primo.apply((r) => addBranch(r, { id: "infra", owner: "ada", vision: "deploy ripetibile", at: 1000 }));
    primo.apply((r) => addNode(r, { id: "N01", branch: "infra", title: "pipeline", mandate: "ci verde", by: "ada", at: 1001 }));

    assert.ok(existsSync(join(dir, "conv-1.ramification.json")), "il file del piano deve esistere");

    const secondo = RamificationStore.open(dir, "conv-1");
    assert.equal(secondo.has(), true);
    assert.equal(secondo.current()?.goal, "primo cliente pagante");
    assert.equal(secondo.current()?.nodes["N01"]?.mandate, "ci verde");

    assert.equal(RamificationStore.open(dir, "conv-2").has(), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("creare due volte non azzera il piano", () => {
  const dir = tmp();
  try {
    const store = RamificationStore.open(dir, "conv-1");
    store.create({ goal: "primo", at: 1000 });
    const secondo = store.create({ goal: "secondo", at: 1001 });
    assert.equal(secondo.ok, false);
    assert.match(secondo.reason, /esiste gia'/);
    assert.equal(store.current()?.goal, "primo", "il piano originale resta");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("un rifiuto non lascia il file a meta', ma lascia la traccia", () => {
  const dir = tmp();
  try {
    const store = RamificationStore.open(dir, "conv-1");
    store.create({ goal: "obiettivo", at: 1000 });
    const esito = store.apply((r) => addNode(r, {
      id: "N01", branch: "inesistente", title: "x", mandate: "y", by: "ada", at: 1001,
    }));
    assert.equal(esito.ok, false);
    assert.equal(Object.keys(store.current()?.nodes ?? {}).length, 0, "nessun nodo scritto");
    const salvato = JSON.parse(readFileSync(join(dir, "conv-1.ramification.json"), "utf8")) as {
      roadmap: { log: { kind: string }[] };
    };
    assert.equal(salvato.roadmap.log.at(-1)?.kind, "refused", "il rifiuto resta nel registro");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("il ciclo intero passa dai tool: piano, presa, consegna, giudizio, sblocco", async () => {
  const dir = tmp();
  try {
    const lorenzo = ctx(dir, { sessionId: "sess-prodotto" });

    const piano = await run("ram_plan", {
      goal: "portare la piattaforma al primo cliente",
      acceptance: ["funziona in produzione"],
      founders: ["orchestratore"],
      branches: [{ id: "prodotto", owner: "orchestratore", vision: "un flusso che il cliente completa da solo" }],
      nodes: [
        { id: "N01", branch: "prodotto", title: "onboarding", mandate: "registrazione e primo accesso" },
        { id: "N02", branch: "prodotto", title: "pagamento", mandate: "checkout", after: ["N01"] },
      ],
    }, lorenzo);
    assert.match(piano, /prendibili adesso[^:]*: N01/);

    assert.match(await run("ram_take", { node: "N02" }, lorenzo), /nodo bloccato: prima serve N01/);

    const preso = await run("ram_take", { node: "N01" }, lorenzo);
    assert.match(preso, /mandato: registrazione e primo accesso/);
    assert.match(preso, /visione del ramo: un flusso che il cliente completa da solo/);

    assert.match(
      await run("ram_submit", { node: "N01", artifact: "src/onboarding", evidence: [] }, lorenzo),
      /senza prove/,
    );

    assert.match(
      await run("ram_submit", {
        node: "N01",
        artifact: "src/onboarding",
        tests: ["e2e onboarding"],
        evidence: ["registrazione completata a mano"],
        commit: "abc123",
      }, lorenzo),
      /consegnato, in attesa di giudizio/,
    );

    assert.match(await run("ram_status", {}, lorenzo), /bloccati N02/);

    await run("ram_ask", { node: "N01", who: "ada", question: "regge il blu/verde?" }, lorenzo);
    const giudizio = await run("ram_judge", {
      node: "N01", decision: "pass", reason: "ada conferma", consulted: ["ada"],
    }, lorenzo);
    assert.match(giudizio, /prendibili adesso[^:]*: N02/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("il collaboratore propone, l'orchestratore decide: il piano cambia solo alla fine", async () => {
  const dir = tmp();
  try {
    const capo = ctx(dir);
    await run("ram_plan", {
      goal: "obiettivo lungo",
      founders: ["orchestratore"],
      branches: [{ id: "infra", owner: "ada", vision: "deploy osservabile" }],
      nodes: [
        { id: "N01", branch: "infra", title: "pipeline", mandate: "ci" },
        { id: "N02", branch: "infra", title: "metriche", mandate: "push", after: ["N01"] },
      ],
    }, capo);

    const ada = ctx(dir, {
      sessionId: "sess-ada",
      planStoreId: "sess-1",
      kingdom: { id: "k1", self: "ada" },
    });

    const proposta = await run("ram_propose", {
      id: "P1",
      branch: "infra",
      reason: "il provider non espone metriche push",
      retarget: [{ id: "N02", mandate: "metriche in pull" }],
    }, ada);
    assert.match(proposta, /in attesa/);

    const store = RamificationStore.open(dir, "sess-1");
    assert.equal(store.current()?.nodes["N02"]?.mandate, "push");

    assert.match(await run("ram_decide", { id: "P1", accept: true, reason: "faccio io" }, ada), /team che ha aperto/);

    const deciso = await run("ram_decide", { id: "P1", accept: true, reason: "ha ragione" }, capo);
    assert.match(deciso, /ramo infra/);
    assert.equal(RamificationStore.open(dir, "sess-1").current()?.nodes["N02"]?.mandate, "metriche in pull");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("due sessioni diverse si parlano e la provenienza e' scritta nella riga", async () => {
  const dir = tmp();
  try {
    const capo = ctx(dir);
    await run("ram_plan", {
      goal: "obiettivo lungo",
      founders: ["orchestratore"],
      branches: [
        { id: "prodotto", owner: "orchestratore", vision: "flusso cliente" },
        { id: "infra", owner: "ada", vision: "deploy osservabile" },
      ],
      nodes: [
        { id: "N01", branch: "prodotto", title: "onboarding", mandate: "flusso" },
        { id: "N10", branch: "infra", title: "deploy", mandate: "pipeline" },
      ],
    }, capo);

    const sessioneProdotto = ctx(dir, { sessionId: "sess-prodotto", planStoreId: "sess-1" });
    const sessioneInfra = ctx(dir, {
      sessionId: "sess-infra",
      planStoreId: "sess-1",
      kingdom: { id: "k1", self: "ada" },
    });
    await run("ram_take", { node: "N01" }, sessioneProdotto);
    await run("ram_take", { node: "N10" }, sessioneInfra);

    assert.equal(
      await run("ram_tell", { from: "N10", to: "N01", text: "niente sessioni sticky sul deploy" }, sessioneInfra),
      "inviato",
    );

    const letto = await run("ram_hear", { node: "N01" }, sessioneProdotto);
    assert.match(letto, /\[altra sessione\] ada · nodo N10 · ramo infra · sessione sess-infra/);
    assert.match(letto, /niente sessioni sticky sul deploy/);

    assert.equal(await run("ram_hear", { node: "N10" }, sessioneInfra), "niente dalle altre sessioni");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("senza sessione persistente i tool lo dicono invece di fingere", async () => {
  const senzaDisco = {
    cwd: ".",
    signal: new AbortController().signal,
    confirm: async () => true,
  } as ToolContext;
  assert.match(await run("ram_status", {}, senzaDisco), /non disponibile/);
  assert.match(await run("ram_plan", { goal: "x" }, senzaDisco), /non disponibile/);
});
