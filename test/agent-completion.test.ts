import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { AgentEvent, ModelTurn, Provider } from "../src/core/types.js";
import { builtinTools } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

function harness(turns: readonly ModelTurn[], env: NodeJS.ProcessEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), "talos-completion-"));
  const config = buildConfig({
    cwd: root,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv,
  });
  const session = Session.create(config.sessionDir, "s-completion");
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  let calls = 0;
  const requests: Parameters<Provider["complete"]>[0][] = [];
  const provider: Provider = {
    id: "completion-test",
    models: ["model"],
    async complete(request) {
      requests.push(request);
      const turn = turns[Math.min(calls, turns.length - 1)];
      calls += 1;
      if (!turn) throw new Error("nessun turno di test configurato");
      return turn;
    },
  };
  const events: AgentEvent[] = [];
  return {
    calls: () => calls,
    requests,
    config,
    events,
    session,
    run: (input = "esegui il task") => runTurn(
      { provider, tools, session, config, env, confirm: async () => true },
      input,
      (event) => events.push(event),
      new AbortController().signal,
    ),
  };
}

const end = (text: string): ModelTurn => ({ text, toolCalls: [], stopReason: "end" });
const proceed = () => end(JSON.stringify({ decision: "continue", reason: "Implementazione richiesta ancora incompleta", nextAction: "Completa e verifica l'implementazione richiesta" }));

test("finale vuota: un recupero bounded ottiene una conclusione reale", async () => {
  const h = harness([end(""), end("Completato e verificato.")]);
  await h.run();

  assert.equal(h.calls(), 2);
  assert.ok(h.events.some((event) => event.type === "done"));
  assert.ok(!h.events.some((event) => event.type === "error"));
  assert.ok(!h.session.history().some((message) => message.role === "assistant" && message.content.length === 0));
  assert.match(h.requests[1]?.turnContext ?? "", /TALOS_FINAL_GUARD/);
  const projectedMessages = h.requests[1]?.messages
    .flatMap((message) => message.content.map((part) => part.type === "text" ? part.text : ""))
    .join("\n") ?? "";
  assert.doesNotMatch(projectedMessages, /TALOS_FINAL_GUARD/);
  assert.doesNotMatch(JSON.stringify(h.session.history()), /TALOS_FINAL_GUARD/);
});

test("finale sempre vuota: errore esplicito, mai assistant vuoto o done", async () => {
  const h = harness([end("")]);
  await h.run();

  assert.equal(h.calls(), 2);
  assert.ok(h.events.some((event) => event.type === "error"));
  assert.ok(!h.events.some((event) => event.type === "done"));
  assert.ok(!h.session.history().some((message) => message.role === "assistant" && message.content.length === 0));
});

test("piano pending: il modello valuta la necessita prima della ripresa", async () => {
  const h = harness([
    {
      text: "",
      toolCalls: [{
        type: "tool_call",
        id: "plan-1",
        name: "gobidgroup_plan",
        input: { castle: "master", title: "Consegna", tasks: ["Implementa", "Verifica"] },
      }],
      stopReason: "tool_use",
    },
    end("Ho finito."),
    proceed(),
    {
      text: "",
      toolCalls: [
        { type: "tool_call", id: "mark-1", name: "gobidgroup_mark", input: { castle: "master", task: "T01", status: "completed", evidence: "src/app.ts aggiornato; bun test: passed" } },
        { type: "tool_call", id: "mark-2", name: "gobidgroup_mark", input: { castle: "master", task: "T02", status: "completed", evidence: "test/app.test.ts eseguito; bun test: passed" } },
      ],
      stopReason: "tool_use",
    },
    end("Completato; implementazione e verifica risultano concluse."),
  ]);
  await h.run();

  assert.equal(h.calls(), 5);
  assert.deepEqual(h.requests[2]?.tools, [], "la valutazione non puo eseguire strumenti");
  assert.ok(h.events.some((event) => event.type === "status" && /prosecuzione valutata/.test(event.label)));
  assert.doesNotMatch(JSON.stringify(h.session.history()), /TALOS_COMPLETION_GUARD|nextAction/);
  assert.ok(h.events.some((event) => event.type === "done"));
  assert.ok(!h.events.some((event) => event.type === "error"));
});

test("piano ancora aperto al cap: segnala i ref e non dichiara successo", async () => {
  const h = harness([
    {
      text: "",
      toolCalls: [{
        type: "tool_call",
        id: "plan-1",
        name: "gobidgroup_plan",
        input: { castle: "api", title: "API", tasks: ["Implementa endpoint"] },
      }],
      stopReason: "tool_use",
    },
    end("Fatto."),
    proceed(),
    end("Fatto."),
  ], { TALOS_MAX_COMPLETION_REPAIRS: "1" } as NodeJS.ProcessEnv);
  await h.run();

  assert.equal(h.calls(), 4);
  const failure = h.events.find((event): event is Extract<AgentEvent, { type: "error" }> => event.type === "error");
  assert.match(failure?.message ?? "", /api\/T01 \(pending\)/);
  assert.ok(!h.events.some((event) => event.type === "done"));
});

test("errore provider vuoto: produce sempre una spiegazione e non sporca la sessione", async () => {
  const h = harness([{ text: "", toolCalls: [], stopReason: "error" }]);
  await h.run();

  const failure = h.events.find((event): event is Extract<AgentEvent, { type: "error" }> => event.type === "error");
  assert.match(failure?.message ?? "", /provider.*interrotto/i);
  assert.ok(!h.session.history().some((message) => message.role === "assistant"));
});

test("max_tokens vuoto: usa l'auto-continuazione, non il guard della finale vuota", async () => {
  const h = harness([
    { text: "", toolCalls: [], stopReason: "max_tokens" },
    end("Completato dopo la continuazione."),
  ]);
  await h.run();

  assert.equal(h.calls(), 2);
  assert.ok(h.events.some((event) => event.type === "status" && /output troncato/.test(event.label)));
  assert.ok(!h.events.some((event) => event.type === "status" && /risposta finale assente/.test(event.label)));
  assert.ok(h.events.some((event) => event.type === "done"));
  assert.ok(!h.session.history().some((message) => message.role === "assistant" && message.content.length === 0));
});

test("tool_use senza tool call: fallisce chiuso e non persiste una falsa finale", async () => {
  const h = harness([{ text: "sto per usare un tool", toolCalls: [], stopReason: "tool_use" }]);
  await h.run();

  assert.equal(h.calls(), 1);
  const failure = h.events.find((event): event is Extract<AgentEvent, { type: "error" }> => event.type === "error");
  assert.match(failure?.message ?? "", /tool_use senza fornire una tool call valida/);
  assert.ok(!h.events.some((event) => event.type === "done"));
  assert.ok(!h.session.history().some((message) => message.role === "assistant"));
});

test("piano pending stantio: 'aggiorna README' non riattiva guard o nextAction", async () => {
  const h = harness([end("README aggiornato e verificato.")]);
  GobidGroupPlanStore.open(h.config.sessionDir, h.session.id)
    .setCastle("legacy", "VECCHIO-PENDING-UNICO", ["Task precedente non correlato"]);

  await h.run("aggiorna README");

  assert.equal(h.calls(), 1, "il vecchio pending non deve forzare turni di repair");
  assert.ok(h.events.some((event) => event.type === "done"));
  const prompt = h.requests[0]?.messages
    .flatMap((message) => message.content.map((part) => part.type === "text" ? part.text : ""))
    .join("\n") ?? "";
  assert.doesNotMatch(prompt, /legacy\/T01: Task precedente non correlato/);
});

test("richiesta stretta di continuazione: un pending esistente resta vincolante", async () => {
  const h = harness([end("Mi fermo qui.")], { TALOS_MAX_COMPLETION_REPAIRS: "1" } as NodeJS.ProcessEnv);
  GobidGroupPlanStore.open(h.config.sessionDir, h.session.id)
    .setCastle("legacy", "Lavoro da riprendere", ["Completa migrazione"]);

  await h.run("continua da dove eri rimasto");

  assert.equal(h.calls(), 2);
  assert.ok(h.events.some((event) => event.type === "error"));
  assert.ok(!h.events.some((event) => event.type === "done"));
});

test("consiglio e setup manuale: errore e todo aperta non avviano gli script dell'utente", async () => {
  const h = harness([
    { text: "", toolCalls: [{ type: "tool_call", id: "plan", name: "gobidgroup_plan",
      input: { castle: "setup", title: "Configurazione manuale", tasks: ["Configura le credenziali"] } }], stopReason: "tool_use" },
    { text: "", toolCalls: [{ type: "tool_call", id: "read", name: "read_file",
      input: { path: "missing-settings.json" } }], stopReason: "tool_use" },
    end("Puoi configurare le credenziali manualmente seguendo questi passaggi."),
    end(JSON.stringify({ decision: "wait_for_user", reason: "La configurazione manuale spetta all'utente" })),
    { text: "", toolCalls: [{ type: "tool_call", id: "unwanted", name: "bash",
      input: { command: "echo SHOULD_NOT_RUN" } }], stopReason: "tool_use" },
  ]);
  await h.run("Vorrei solo un consiglio: come posso configurarlo manualmente? Non eseguire lo script.");
  assert.equal(h.calls(), 4);
  assert.match(h.requests[2]?.turnContext ?? "", /TALOS_ERROR_REVIEW/);
  assert.deepEqual(h.requests[3]?.tools, []);
  assert.ok(!h.events.some(event => event.type === "tool_call" && event.call.name === "bash"));
  assert.ok(h.events.some(event => event.type === "done"));
  assert.equal(GobidGroupPlanStore.open(h.config.sessionDir, h.session.id).castle("setup")?.tasks[0]?.status, "pending");
});

test("consiglio concluso: il modello puo fermarsi senza completare una todo creata nel turno", async () => {
  const h = harness([
    { text: "", toolCalls: [{ type: "tool_call", id: "plan", name: "gobidgroup_plan",
      input: { castle: "options", title: "Opzioni", tasks: ["Installa la soluzione scelta"] } }], stopReason: "tool_use" },
    end("Queste sono le alternative, con vantaggi e limiti."),
    end(JSON.stringify({ decision: "stop", reason: "Il confronto richiesto e stato consegnato" })),
  ]);
  await h.run("Confronta le opzioni e consigliami, decidero io cosa installare.");
  assert.equal(h.calls(), 3);
  assert.ok(h.events.some(event => event.type === "done"));
  assert.ok(!h.events.some(event => event.type === "error"));
  assert.equal(GobidGroupPlanStore.open(h.config.sessionDir, h.session.id).castle("options")?.tasks[0]?.status, "pending");
});

test("un vecchio task running non sequestra una nuova domanda di consiglio", async () => {
  const h = harness([end("Ti consiglio di configurarlo manualmente.")]);
  const store = GobidGroupPlanStore.open(h.config.sessionDir, h.session.id);
  store.setCastle("legacy", "OLD-RUNNING-SENTINEL", ["Esegui installazione precedente"]);
  store.mark("legacy", "T01", "running");
  await h.run("Adesso vorrei solo un consiglio sulla configurazione manuale.");
  assert.equal(h.calls(), 1);
  assert.ok(h.events.some(event => event.type === "done"));
  assert.equal(store.castle("legacy")?.tasks[0]?.status, "running");
});

test("una valutazione con tool call non autorizza la ripresa e non viene eseguita", async () => {
  const h = harness([
    { text: "", toolCalls: [{ type: "tool_call", id: "plan", name: "gobidgroup_plan",
      input: { castle: "setup", title: "Setup", tasks: ["Installa"] } }], stopReason: "tool_use" },
    end("Attendo il tuo intervento."),
    { text: "", toolCalls: [{ type: "tool_call", id: "unwanted", name: "bash",
      input: { command: "echo SHOULD_NOT_RUN" } }], stopReason: "tool_use" },
  ]);
  await h.run("Spiegami il setup che dovro fare manualmente.");
  assert.equal(h.calls(), 3);
  assert.ok(!h.events.some(event => event.type === "tool_call" && event.call.name === "bash"));
  assert.ok(h.events.some(event => event.type === "error" && /nessuna ripresa automatica/.test(event.message)));
});

test("i cambiamenti di stato della todo non azzerano il limite delle riprese", async () => {
  const h = harness([
    { text: "", toolCalls: [{ type: "tool_call", id: "plan", name: "gobidgroup_plan",
      input: { castle: "work", title: "Work", tasks: ["Implementa"] } }], stopReason: "tool_use" },
    end("Fatto."), proceed(),
    { text: "", toolCalls: [{ type: "tool_call", id: "mark", name: "gobidgroup_mark",
      input: { castle: "work", task: "T01", status: "running" } }], stopReason: "tool_use" },
    end("Fatto."), proceed(),
  ], { TALOS_MAX_COMPLETION_REPAIRS: "1" });
  await h.run("Implementa il task e verifica il risultato.");
  assert.equal(h.calls(), 5);
  assert.ok(h.events.some(event => event.type === "error" && /Task incompleto/.test(event.message)));
});
