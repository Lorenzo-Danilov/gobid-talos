import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUserInbox, pendingText } from "../src/core/user-inbox.js";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { AgentEvent, Message, ModelTurn, Provider, SpawnAgentSpec } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { PromptQueue } from "../src/tui/prompt-queue.js";
import { teamEngageTool } from "../src/tools/team-tools.js";

test("inbox: accoda, svuota e assegna id distinti", () => {
  const inbox = createUserInbox();
  assert.equal(inbox.pending, 0);
  assert.deepEqual(inbox.drain(), []);

  const first = inbox.push("aspetta, l'altro file");
  const second = inbox.push([{ type: "text", text: "e guarda i test" }], "mio-id");
  assert.equal(inbox.pending, 2);
  assert.notEqual(first, second);
  assert.equal(second, "mio-id", "l'host puo' imporre l'id per correlarlo al suo messaggio");

  const drained = inbox.drain();
  assert.equal(drained.length, 2);
  assert.equal(pendingText(drained[0]!), "aspetta, l'altro file");
  assert.equal(pendingText(drained[1]!), "e guarda i test");
  assert.equal(inbox.pending, 0, "il drain svuota: nessun messaggio viene consegnato due volte");
});

test("inbox: Invia ora promuove un messaggio senza duplicarlo", () => {
  const inbox = createUserInbox(() => 123);
  inbox.push("prima richiesta", "m1");
  inbox.push("correzione urgente", "m2");
  inbox.push("ultima richiesta", "m3");

  assert.equal(inbox.promote("m2"), true);
  assert.equal(inbox.promote("assente"), false);
  const drained = inbox.drain();
  assert.deepEqual(drained.map((message) => message.id), ["m2", "m1", "m3"]);
  assert.equal(inbox.pending, 0);
});


function harness(id: string, provider: Provider) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-inbox-"));
  const env: NodeJS.ProcessEnv = {
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_CTX_LEARN: "0",
    TALOS_HOST_PROFILE: "chat",
  };
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, id);
  const tools = new ToolRegistry();
  tools.register({
    name: "peek",
    description: "legge qualcosa",
    schema: { type: "object", properties: {} },
    handler: async () => "contenuto",
  });
  return { deps: { provider, tools, session, config, env, confirm: async () => true } };
}

function textOf(messages: readonly Message[]): string {
  return messages
    .flatMap((m) => m.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text))
    .join("\n");
}

test("turno: un messaggio arrivato durante il lavoro entra dopo la tool call, non a fine risposta", async () => {
  const inbox = createUserInbox();
  const seen: string[] = [];
  let round = 0;
  const provider: Provider = {
    id: "inbox-test",
    models: [],
    async complete(request): Promise<ModelTurn> {
      seen.push(textOf(request.messages));
      round += 1;
      if (round === 1) {
        inbox.push("fermati, guarda invece il modulo beta");
        return {
          text: "",
          toolCalls: [{ type: "tool_call", id: "t1", name: "peek", input: {} }],
          stopReason: "tool_use",
        };
      }
      return { text: "ok", toolCalls: [], stopReason: "end" };
    },
  };

  const { deps } = harness("inbox-mid", provider);
  const events: AgentEvent[] = [];
  await runTurn({ ...deps, inbox }, "analizza il modulo alfa", (e) => events.push(e), new AbortController().signal);

  assert.equal(seen.length, 2, "due giri: il primo con la tool call, il secondo dopo gli esiti");
  assert.doesNotMatch(seen[0]!, /modulo beta/, "al primo giro il messaggio non era ancora arrivato");
  assert.match(seen[1]!, /fermati, guarda invece il modulo beta/, "entra nel giro subito dopo la tool call");

  const taken = events.filter((e): e is Extract<AgentEvent, { type: "user_message" }> => e.type === "user_message");
  assert.equal(taken.length, 1, "la presa in carico viene annunciata una volta sola");
  assert.match(taken[0]!.text, /modulo beta/);
  assert.ok(taken[0]!.at > 0, "l'evento porta l'istante della presa in carico");
  assert.ok(taken[0]!.id, "e l'id con cui l'host lo correla al proprio messaggio");
});

test("turno: un messaggio arrivato mentre il modello risponde tiene aperto il giro", async () => {
  const inbox = createUserInbox();
  let round = 0;
  const seen: string[] = [];
  const provider: Provider = {
    id: "inbox-late",
    models: [],
    async complete(request): Promise<ModelTurn> {
      seen.push(textOf(request.messages));
      round += 1;
      if (round === 1) inbox.push("aggiungi anche il test");
      return { text: `risposta ${round}`, toolCalls: [], stopReason: "end" };
    },
  };

  const { deps } = harness("inbox-late", provider);
  const events: AgentEvent[] = [];
  await runTurn({ ...deps, inbox }, "sistema il parser", (e) => events.push(e), new AbortController().signal);

  assert.equal(seen.length, 2, "il turno prosegue invece di chiudersi e far ripartire l'utente da zero");
  assert.match(seen[1]!, /aggiungi anche il test/);
  assert.equal(events.filter((e) => e.type === "done").length, 1, "un solo done, a lavoro finito");
});

test("turno: senza casella il comportamento resta quello classico", async () => {
  let rounds = 0;
  const provider: Provider = {
    id: "inbox-absent",
    models: [],
    async complete(): Promise<ModelTurn> {
      rounds += 1;
      return { text: "ok", toolCalls: [], stopReason: "end" };
    },
  };
  const { deps } = harness("inbox-absent", provider);
  const events: AgentEvent[] = [];
  await runTurn(deps, "ciao", (e) => events.push(e), new AbortController().signal);
  assert.equal(rounds, 1);
  assert.equal(events.filter((e) => e.type === "user_message").length, 0);
});

test("TUI queue: only the edited urgent message enters the active turn; later work remains queued", async () => {
  const queue = new PromptQueue();
  let round = 0;
  const seen: string[] = [];
  const provider: Provider = { id: "queue-boundary", models: [], async complete(request) {
    seen.push(textOf(request.messages));
    if (++round === 1) {
      queue.add("lavoro successivo");
      const urgent = queue.add("testo obsoleto", "during-turn");
      queue.update(urgent.id, "correzione urgente aggiornata");
      const cancelled = queue.add("messaggio eliminato", "during-turn");
      queue.remove(cancelled.id);
      return { text: "", toolCalls: [{ type: "tool_call", id: "t1", name: "peek", input: {} }], stopReason: "tool_use" };
    }
    return { text: "ok", toolCalls: [], stopReason: "end" };
  } };
  const { deps } = harness("managed-queue", provider);
  const events: AgentEvent[] = [];
  await runTurn({ ...deps, inbox: queue.inbox }, "lavoro iniziale", e => events.push(e), new AbortController().signal);
  assert.match(seen[1]!, /correzione urgente aggiornata/);
  assert.doesNotMatch(seen.join("\n"), /testo obsoleto|messaggio eliminato|lavoro successivo/);
  const arrivals = events.filter(e => e.type === "user_message");
  assert.equal(arrivals.length, 1);
  assert.equal(queue.acknowledge(arrivals[0]!.id), "correzione urgente aggiornata");
  assert.equal(queue.takeNext()?.text, "lavoro successivo");
  assert.equal(queue.length, 0);
});

for (const failure of ["reject", "return"] as const) test(`Invia subito interrupts streaming (${failure}) and continues without partial tool calls`, async () => {
  const queue = new PromptQueue();
  const events: AgentEvent[] = [];
  const seen: string[] = [];
  let lateDelta: (() => void) | undefined;
  let requestAborted = false;
  const provider: Provider = { id: "immediate", models: [], async complete(request) {
    seen.push(textOf(request.messages));
    if (seen.length > 1) return { text: "correzione ricevuta", toolCalls: [], stopReason: "end" };
    request.onDelta?.("risposta parziale");
    request.onToolDelta?.({ id: "partial", name: "peek", index: 0, delta: "{" });
    lateDelta = () => request.onDelta?.("testo scaduto");
    return await new Promise<ModelTurn>((resolve, reject) => {
      request.signal.addEventListener("abort", () => {
        requestAborted = true;
        if (failure === "reject") reject(new Error("aborted"));
        else resolve({ text: "aborted", toolCalls: [{ type: "tool_call", id: "partial", name: "peek", input: {} }], stopReason: "error" });
      }, { once: true });
      queueMicrotask(() => {
        queue.add("prossimo lavoro");
        const urgent = queue.add("correzione immediata");
        queue.sendNow(urgent.id);
      });
    });
  } };
  const { deps } = harness(`interrupt-${failure}`, provider);
  const controller = new AbortController();
  const safety = setTimeout(() => controller.abort(), 2000);
  try { await runTurn({ ...deps, inbox: queue.inbox }, "richiesta iniziale", e => events.push(e), controller.signal); }
  finally { clearTimeout(safety); }
  lateDelta?.();
  assert.equal(requestAborted, true);
  assert.equal(controller.signal.aborted, false, "only the provider request is interrupted");
  assert.equal(seen.length, 2);
  assert.match(seen[1]!, /risposta parziale.*\ncorrezione immediata/s);
  assert.doesNotMatch(seen[1]!, /prossimo lavoro/);
  assert.equal(events.filter(e => e.type === "user_message" && e.immediate).length, 1);
  assert.equal(events.filter(e => e.type === "tool_call" || e.type === "error").length, 0);
  assert.equal(events.filter(e => e.type === "text" && e.delta === "testo scaduto").length, 0);
  assert.equal(deps.session.history().flatMap(m => m.content).filter(p => p.type === "tool_call").length, 0);
  assert.equal(queue.takeNext()?.text, "prossimo lavoro");
});

test("Invia subito during a tool preserves the call/result pair and reads the message before the next response", async () => {
  const queue = new PromptQueue();
  const events: AgentEvent[] = [];
  let round = 0;
  const provider: Provider = { id: "immediate-tool", models: [], async complete(request) {
    if (++round === 1) return { text: "", toolCalls: [{ type: "tool_call", id: "running-tool", name: "wait_tool", input: {} }], stopReason: "tool_use" };
    assert.match(textOf(request.messages), /correzione durante operazione/);
    const roles = request.messages.slice(-3).map(m => m.role);
    assert.deepEqual(roles, ["assistant", "tool", "user"]);
    return { text: "ok", toolCalls: [], stopReason: "end" };
  } };
  const { deps } = harness("immediate-tool", provider);
  deps.tools.register({ name: "wait_tool", description: "operazione", schema: { type: "object", properties: {} }, handler: async () => {
    queue.add("correzione durante operazione", "immediate");
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(queue.length, 1, "input waits until the tool result is recorded");
    return "completato";
  } });
  await runTurn({ ...deps, inbox: queue.inbox }, "avvia", e => events.push(e), new AbortController().signal);
  assert.equal(round, 2);
  assert.ok(events.findIndex(e => e.type === "tool_result") < events.findIndex(e => e.type === "user_message"));
  assert.equal(queue.length, 0);
});

for (const strategy of ["engage", "fallback", "default-model"]) {
  test(`team queue during streaming: ${strategy} delegates the new requests before completing`, async () => {
    const queue = new PromptQueue();
    const seen: string[] = [];
    const events: AgentEvent[] = [];
    const launches: SpawnAgentSpec[][] = [];
    const requests = ["Correggi la coda salvata", "Mostra la modalita fast", "Compatta il footer"];
    const provider: Provider = { id: `queued-team-${strategy}`, models: [], async complete(request) {
      seen.push(textOf(request.messages));
      if (seen.length === 1) {
        return await new Promise<ModelTurn>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => reject(new Error("interrotto dall'invio al team")), { once: true });
          queueMicrotask(() => { requests.forEach(text => queue.add(text)); queue.sendToTeam(); });
        });
      }
      for (const text of requests) assert.ok(seen.at(-1)!.includes(text));
      if (seen.length === 3 && strategy !== "fallback") return { text: "", stopReason: "tool_use", toolCalls: [{
        type: "tool_call", id: "queued-team", name: "team_engage", input: { members: requests.map((mandate, index) =>
          ({ slug: `request-${index + 1}`, mandate })) },
      }] };
      return { text: "Completato", toolCalls: [], stopReason: "end" };
    } };
    const { deps } = harness(`queued-team-${strategy}`, provider);
    deps.tools.register(teamEngageTool);
    const confirmations: string[] = [];
    const controller = new AbortController();
    const safety = setTimeout(() => controller.abort(), 3000);
    try {
      await runTurn({ ...deps, config: { ...deps.config,
        ...(strategy === "default-model" ? { autoDelegatePlans: false, workerModelPool: undefined }
          : { workerModelPool: ["other/specialist"] }) }, inbox: queue.inbox,
        confirm: async action => { confirmations.push(action); return true; },
        spawnKingdom: async members => { launches.push([...members]); return "Richieste implementate e verificate"; },
      }, "Leggi il file iniziale", event => events.push(event), controller.signal);
    } finally { clearTimeout(safety); }
    assert.equal(controller.signal.aborted, false);
    assert.equal(seen.length, 4);
    assert.match(seen[2]!, /TALOS_DELEGATION_GUARD/);
    assert.equal(launches.length, 1);
    for (const text of requests) assert.ok(launches[0]!.some(member => member.goal.includes(text)));
    if (strategy !== "fallback") assert.equal(launches[0]!.length, 3);
    assert.deepEqual(confirmations, ["team_engage"]);
    assert.equal(events.filter(event => event.type === "user_message" && event.immediate).length, 1);
    assert.equal(events.filter(event => event.type === "done").length, 1);
    assert.equal(queue.length, 0);
    assert.equal(deps.session.history().filter(message => message.role === "user"
      && textOf([message]).includes("Ingaggia il team e implementa tutte le 3 richieste")).length, 1);
  });
}


test("inbox: immediate notifies current and late listeners, unsubscribe cleans up", () => {
  const inbox = createUserInbox();
  let calls = 0;
  const off = inbox.onImmediate!(() => { calls++; });
  inbox.push("urgente", "urgent");
  assert.equal(calls, 0);
  assert.equal(inbox.promote("urgent"), true);
  assert.equal(calls, 1);
  let late = 0;
  const offLate = inbox.onImmediate!(() => { late++; });
  assert.equal(late, 1);
  assert.equal(inbox.drain()[0]?.immediate, true);
  off(); offLate();
  inbox.push("successivo", "next"); inbox.promote("next");
  assert.equal(calls, 1);
  assert.equal(late, 1);
});

test("inbox: manual compaction is a control queue, not a synthetic user prompt", () => {
  const inbox = createUserInbox();
  inbox.requestCompact!("conserva API");
  assert.equal(inbox.pending, 0);
  assert.equal(inbox.pendingCompactions, 1);
  assert.deepEqual(inbox.drainCompactions!(), [{ instructions: "conserva API" }]);
  assert.deepEqual(inbox.drainCompactions!(), []);
  assert.equal(inbox.pendingCompactions, 0);
});

test("turno: compaction queued during a tool waits for its result and continues the same session", async () => {
  const inbox = createUserInbox();
  let normalCalls = 0;
  let summaries = 0;
  let inTool = false;
  const events: AgentEvent[] = [];
  const provider: Provider = { id: "fake", models: [], async complete(request) {
    if (/compressore di contesto Danilov/.test(request.system)) {
      summaries++;
      assert.equal(inTool, false, "manual compaction must never race an active tool");
      assert.ok(deps.session.history().some(message => message.content.some(part => part.type === "tool_result" && part.callId === "compact-control")));
      assert.match(JSON.stringify(request), /preserva il contratto/);
      return { text: "Contratto API preservato. Task corrente: controlla e continua.", toolCalls: [], stopReason: "end" };
    }
    if (normalCalls++ === 0) return { text: "", stopReason: "tool_use", toolCalls: [
      { type: "tool_call", id: "compact-control", name: "request_compact", input: {} },
    ] };
    assert.ok(deps.session.lastCompaction, "the provider continues after real session compaction");
    return { text: "Controllo completato nella stessa sessione", toolCalls: [], stopReason: "end" };
  } };
  const { deps } = harness("compact-control", provider);
  deps.tools.register({ name: "request_compact", description: "test", schema: { type: "object", properties: {} }, handler: async () => {
    inTool = true;
    inbox.requestCompact!("preserva il contratto");
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(summaries, 0);
    inTool = false;
    return "tool completato";
  } });
  for (let i = 0; i < 6; i++) deps.session.append({ role: i % 2 ? "assistant" : "user", content: [{ type: "text", text: `Storico ${i}: ${"dettaglio ".repeat(100)}` }] });
  await runTurn({ ...deps, inbox, config: { ...deps.config, compaction: { ...deps.config.compaction,
    enabled: false, perRoom: false, keepRecentTokens: 1 } } }, "controlla e continua", event => events.push(event), new AbortController().signal);
  assert.equal(normalCalls, 2);
  assert.ok(summaries >= 1);
  assert.equal(events.filter(event => event.type === "compacted").length, 1);
  assert.equal(events.filter(event => event.type === "done").length, 1);
  assert.equal(events.filter(event => event.type === "user_message").length, 0, "slash command must not become a prompt");
  assert.equal(inbox.pendingCompactions, 0);
});
