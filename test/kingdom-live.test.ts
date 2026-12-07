import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runKingdomForHost } from "../src/gobidgroup/kingdom-run.js";
import { kingdomLive, KingdomLive, createWorkerInbox } from "../src/gobidgroup/kingdom-live.js";
import { createUserInbox } from "../src/core/user-inbox.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { buildConfig } from "../src/core/config.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { AgentEvent, ContentPart, ModelTurn, Provider, Tool } from "../src/core/types.js";


const ENV = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_KINGDOM_WORKTREE: "0" } as NodeJS.ProcessEnv;

function kingdomEvents(events: readonly AgentEvent[]) {
  return events.filter((e): e is Extract<AgentEvent, { type: "kingdom" }> => e.type === "kingdom");
}

function harnessWith(dir: string, provider: Provider, extra?: Tool): Harness {
  const providers = new ProviderRegistry();
  providers.register(provider);
  const tools = new ToolRegistry();
  if (extra) tools.register(extra);
  const config = buildConfig({ cwd: dir, model: "fake/m", env: ENV });
  return { providers, tools, config, session: { id: "s-live" } } as unknown as Harness;
}

test("kingdom-run: il discorso del collaboratore esce accorpato come evento say", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-klive-say-"));
  const provider: Provider = {
    id: "fake",
    models: ["m"],
    async complete(): Promise<ModelTurn> {
      return { text: "Ho letto il modulo.\n\nOra sistemo il bordo della card.", toolCalls: [], stopReason: "end" };
    },
  };
  const events: AgentEvent[] = [];
  await runKingdomForHost({
    harness: harnessWith(dir, provider),
    castles: [{ slug: "ui", goal: "sistema la card" }],
    signal: new AbortController().signal,
    sink: (e) => events.push(e),
    confirm: async () => true,
    env: ENV,
  });

  const said = kingdomEvents(events)
    .filter((e) => e.phase === "say")
    .map((e) => (e.phase === "say" ? e.text : ""));
  assert.ok(said.length >= 1, "il testo del vassallo deve raggiungere l'host");
  assert.match(said.join("\n"), /sistemo il bordo della card/);
  assert.ok(
    kingdomEvents(events).every((e) => e.phase !== "say" || e.slug === "ui"),
    "ogni parola resta attribuita a chi l'ha detta",
  );
});

test("kingdom-run: ogni tool call del collaboratore porta con se' l'esito", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-klive-tool-"));
  let turn = 0;
  const provider: Provider = {
    id: "fake",
    models: ["m"],
    async complete(): Promise<ModelTurn> {
      turn += 1;
      if (turn === 1) {
        return {
          text: "",
          toolCalls: [{ type: "tool_call", id: "c1", name: "sonda", input: { path: "src/app.ts" } }],
          stopReason: "tool_use",
        };
      }
      return { text: "fatto", toolCalls: [], stopReason: "end" };
    },
  };
  const rawEvents: AgentEvent[] = [];
  const rawOutput = "esito della sonda " + "dettaglio ".repeat(200);
  const sonda: Tool = {
    name: "sonda",
    description: "tool di prova",
    schema: { type: "object", properties: {} },
    handler: async () => rawOutput,
  };
  const events: AgentEvent[] = [];
  await runKingdomForHost({
    harness: harnessWith(dir, provider, sonda),
    onWorkerEvent: (slug, event) => { assert.equal(slug, "ui"); rawEvents.push(event); },
    castles: [{ slug: "ui", goal: "sonda il file" }],
    signal: new AbortController().signal,
    sink: (e) => events.push(e),
    confirm: async () => true,
    env: ENV,
  });

  const tools = kingdomEvents(events).filter((e) => e.phase === "tool");
  const started = tools.find((e) => e.phase === "tool" && e.state === "start");
  const ended = tools.find((e) => e.phase === "tool" && e.state === "ok");
  assert.ok(started && started.phase === "tool" && started.tool === "sonda");
  assert.ok(started.args?.includes("src/app.ts"), "l'argomento distingue due chiamate allo stesso tool");
  assert.ok(ended && ended.phase === "tool", "senza esito la scheda mostra comandi che non finiscono mai");
  assert.equal(ended.callId, started.callId, "esito e chiamata si agganciano per callId");
  assert.match(ended.output ?? "", /esito della sonda/);
  const rawResults = rawEvents.filter(event => event.type === "tool_result");
  assert.equal(rawResults.length, 1);
  assert.equal(rawResults[0]!.result.output, rawOutput.trim(), "raw actor callback must not receive clamped output");
  assert.equal(rawEvents.filter(event => event.type === "tool_call").length, 1);
  assert.equal(rawEvents.filter(event => event.type === "context_window").length, 2);
});

test("kingdom-run: l'utente scrive al collaboratore mentre lavora e il messaggio viene letto", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-klive-inbox-"));
  const parts: readonly ContentPart[] = [
    { type: "text", text: "usa il token argento, non l'azzurro" },
    { type: "image", mime: "image/png", data: "iVBORw0KGgo=" },
  ];
  const messageId = "live-image-message";
  let turn = 0;
  const provider: Provider = {
    id: "fake",
    models: ["m"],
    async complete(request): Promise<ModelTurn> {
      turn += 1;
      if (turn === 1) {
        return {
          text: "",
          toolCalls: [{ type: "tool_call", id: "c1", name: "attendi", input: {} }],
          stopReason: "tool_use",
        };
      }
      const delivered = request.messages.filter(message => message.role === "user"
        && message.content.some(part => part.type === "text" && part.text.includes("token argento")));
      assert.equal(delivered.length, 1, "the provider receives the user message only once");
      assert.deepEqual(delivered[0]!.content, parts, "image and text survive the runtime boundary together");
      return { text: "ricevuto", toolCalls: [], stopReason: "end" };
    },
  };
  const attendi: Tool = {
    name: "attendi",
    description: "tool di prova",
    schema: { type: "object", properties: {} },
    handler: async () => {
      const outcome = kingdomLive.deliver("", "", "");
      assert.equal(outcome.ok, false, "senza destinatario non si consegna nulla");
      for (let i = 0; i < 50 && !delivered; i += 1) {
        const slugs = kingdomLive.slugs(seenKingdomId);
        if (slugs.includes("ui")) {
          const sent = kingdomLive.deliver(seenKingdomId, "ui", "usa il token argento, non l'azzurro", messageId, parts);
          assert.equal(sent.messageId, messageId);
          assert.equal(sent.ok, true, sent.error ?? "");
          delivered = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return "atteso";
    },
  };
  let seenKingdomId = "";
  let delivered = false;
  const events: AgentEvent[] = [];
  await runKingdomForHost({
    harness: harnessWith(dir, provider, attendi),
    castles: [{ slug: "ui", goal: "aspetta istruzioni" }],
    signal: new AbortController().signal,
    sink: (e) => {
      events.push(e);
      if (e.type === "kingdom" && e.phase === "start") seenKingdomId = e.kingdomId;
    },
    confirm: async () => true,
    env: ENV,
  });

  assert.equal(turn, 2);
  assert.equal(delivered, true, "il collaboratore vivo deve essere raggiungibile");
  const inbox = kingdomEvents(events).filter((e) => e.phase === "inbox");
  assert.equal(inbox.length, 1, "il messaggio letto va segnalato una volta sola");
  assert.ok(inbox[0]!.phase === "inbox" && inbox[0]!.state === "read");
  assert.equal(inbox[0]!.phase === "inbox" ? inbox[0]!.messageId : undefined, messageId);
  assert.match(inbox[0]!.phase === "inbox" ? inbox[0]!.text : "", /token argento/);
  assert.equal(
    kingdomLive.slugs(seenKingdomId).length,
    0,
    "a regno finito nessuno resta raggiungibile: la UI non deve offrire un campo che non consegna",
  );
});


test("KingdomLive preserves multipart input and messageId through a single inbox delivery", () => {
  const live = new KingdomLive();
  const inbox = createUserInbox(() => 123);
  const parts: readonly ContentPart[] = [
    { type: "text", text: "Guarda questa immagine" },
    { type: "image", mime: "image/png", data: "iVBORw0KGgo=" },
  ];
  live.register("team", "worker", inbox, 123);
  assert.deepEqual(live.deliver("team", "worker", "eco UI", "message-ui-7", parts), { ok: true, messageId: "message-ui-7" });
  assert.equal(inbox.pending, 1);
  assert.deepEqual(inbox.drain(), [{ id: "message-ui-7", parts, queuedAt: 123 }]);
  assert.deepEqual(inbox.drain(), [], "a read message must not be delivered again");
  assert.equal(live.deliver("team", "worker", "", "image-only", [parts[1]!]).ok, true);
  assert.equal(inbox.drain()[0]?.id, "image-only");
  assert.equal(live.deliver("team", "worker", "", undefined, []).ok, false);
  assert.equal(live.deliver("team", "worker", "", undefined, [{ type: "text", text: "  " }]).ok, false);
  live.release("team", "worker");
  assert.equal(live.deliver("team", "worker", "troppo tardi").ok, false);
});

test("KingdomLive stop is honest, isolated and leaves runtime cleanup to release", () => {
  const live = new KingdomLive();
  const parent = new AbortController();
  const worker = new AbortController();
  const sibling = new AbortController();
  const inbox = createUserInbox();
  live.register("team", "legacy", inbox, 123);
  live.register("team", "worker", inbox, 123, { stop: () => worker.abort() });
  live.register("team", "sibling", createUserInbox(), 123, { stop: () => sibling.abort() });
  assert.equal(live.stop("team", "missing").ok, false);
  assert.equal(live.stop("team", "legacy").ok, false, "legacy registration must not pretend to stop");
  assert.deepEqual(live.stop("team", "worker"), { ok: true });
  assert.equal(worker.signal.aborted, true);
  assert.equal(parent.signal.aborted, false);
  assert.equal(sibling.signal.aborted, false);
  assert.equal(live.stop("team", "worker").ok, false);
  assert.equal(live.deliver("team", "worker", "stopping").ok, false);
  assert.equal(live.deliver("team", "sibling", "continua").ok, true);
  live.release("team", "worker");
  assert.equal(live.has("team", "worker"), false);
  assert.equal(live.stop("team", "worker").ok, false);
  live.clear("team");
  assert.deepEqual(live.slugs("team"), []);
});

test("KingdomLive reports stop callback failures instead of a successful arrest", () => {
  const live = new KingdomLive();
  live.register("team", "worker", createUserInbox(), 123, { stop: () => { throw new Error("stop fallito"); } });
  assert.deepEqual(live.stop("team", "worker"), { ok: false, error: "stop fallito" });
  assert.equal(live.deliver("team", "worker", "ancora attivo").ok, true);
});


test("worker inbox can bind an external queue without losing pending media, commands or immediate subscriptions", () => {
  const binding = createWorkerInbox();
  binding.inbox.push([{ type: "image", data: "img", mime: "image/png" }], "pending-image");
  binding.inbox.requestCompact!("preserva API");
  let notified = 0;
  const off = binding.inbox.onImmediate!(() => { notified++; });
  const external = createUserInbox();
  binding.bind(external);
  external.promote("pending-image");
  assert.equal(notified, 1);
  assert.equal(binding.inbox.pending, 1);
  assert.deepEqual(binding.inbox.drain().map(message => message.id), ["pending-image"]);
  assert.deepEqual(binding.inbox.drain(), []);
  assert.deepEqual(binding.inbox.drainCompactions!(), [{ instructions: "preserva API" }]);
  off();
  external.push("second", "second"); external.promote("second");
  assert.equal(notified, 1);
  binding.dispose();
});
