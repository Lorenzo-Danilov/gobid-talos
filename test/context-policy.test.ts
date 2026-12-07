import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextPolicy, isChatHostProfile } from "../src/core/context-policy.js";
import { projectHistoricalPromptImages, runTurn, withTurnContext } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { Message, ModelTurn, Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

test("policy: chat e agente difendono continuita, prefisso e latenza", () => {
  const chat = contextPolicy({ TALOS_HOST_PROFILE: "chat" });
  assert.deepEqual(
    { placement: chat.placement, learning: chat.learning, roomCompaction: chat.roomCompaction, chat: chat.chat },
    { placement: "turn", learning: "deferred", roomCompaction: "threshold", chat: true },
  );

  const agent = contextPolicy({});
  assert.deepEqual(
    { placement: agent.placement, learning: agent.learning, roomCompaction: agent.roomCompaction, chat: agent.chat },
    { placement: "turn", learning: "deferred", roomCompaction: "threshold", chat: false },
  );
});

test("policy: profilo host esplicito, mai dedotto", () => {
  assert.equal(isChatHostProfile({ TALOS_HOST_PROFILE: "chat" }), true);
  assert.equal(isChatHostProfile({ TALOS_HOST_PROFILE: " Chat " }), true);
  assert.equal(isChatHostProfile({ TALOS_HOST_PROFILE: "tui" }), false);
  assert.equal(isChatHostProfile({}), false);
});

test("policy: gli override di ambiente vincono, col vecchio flag booleano ancora valido", () => {
  assert.equal(contextPolicy({ TALOS_CTX_PLACEMENT: "system", TALOS_HOST_PROFILE: "chat" }).placement, "system");
  assert.equal(contextPolicy({ TALOS_CTX_PLACEMENT: "turn" }).placement, "turn");
  assert.equal(contextPolicy({ TALOS_CTX_LEARN: "0" }).learning, "off");
  assert.equal(contextPolicy({ TALOS_CTX_LEARN: "off" }).learning, "off");
  assert.equal(contextPolicy({ TALOS_CTX_LEARN: "deferred", TALOS_HOST_PROFILE: "" }).learning, "deferred");
  assert.equal(contextPolicy({ TALOS_CTX_LEARN: "1", TALOS_HOST_PROFILE: "chat" }).learning, "online");
  assert.equal(contextPolicy({ TALOS_ROOM_COMPACT: "never" }).roomCompaction, "never");
  assert.equal(contextPolicy({ TALOS_ROOM_COMPACT: "threshold" }).roomCompaction, "threshold");
  assert.equal(contextPolicy({ TALOS_COMPACT_AT: "0.85" }).compactAtFraction, 0.85);
  assert.equal(contextPolicy({ TALOS_COMPACT_AT: "1.5" }).compactAtFraction, 0.9);
  assert.equal(contextPolicy({ TALOS_COMPACT_AT: "abc" }).compactAtFraction, 0.9);
});

test("withTurnContext: messaggio effimero prima dell'utente, nessun messaggio esistente toccato", () => {
  const turnMessage: Message = { role: "user", content: [{ type: "text", text: "aggiungi un test" }] };
  const messages: readonly Message[] = [
    { role: "user", content: [{ type: "text", text: "primo task" }] },
    { role: "assistant", content: [{ type: "text", text: "fatto" }] },
    turnMessage,
  ];

  const out = withTurnContext(messages, turnMessage, "[CTX]");
  assert.equal(out.length, 4);
  assert.equal(out[0], messages[0]);
  assert.equal(out[1], messages[1]);
  assert.deepEqual(out[2], { role: "user", content: [{ type: "text", text: "[CTX]" }] });
  assert.equal(out[3], turnMessage, "la richiesta resta l'ultimo user turn, senza essere riscritta");
  assert.deepEqual(turnMessage.content, [{ type: "text", text: "aggiungi un test" }], "nessuna mutazione");
});

test("withTurnContext: il contesto sta in posizione fissa anche a turno avanzato", () => {
  const turnMessage: Message = { role: "user", content: [{ type: "text", text: "sistema il parser" }] };
  const messages: readonly Message[] = [
    turnMessage,
    { role: "assistant", content: [{ type: "tool_call", id: "1", name: "read_file", input: {} }] },
    { role: "tool", content: [{ type: "tool_result", callId: "1", output: "contenuto", isError: false }] },
  ];
  const out = withTurnContext(messages, turnMessage, "[CTX]");
  assert.equal(out.length, 4);
  assert.deepEqual(out[0]?.content, [{ type: "text", text: "[CTX]" }]);
  assert.equal(out[1], turnMessage);
  assert.equal(out[2], messages[1]);
  assert.equal(out[3], messages[2]);
});

test("withTurnContext: senza contesto o senza messaggio utente non cambia nulla", () => {
  const turnMessage: Message = { role: "user", content: [{ type: "text", text: "ciao" }] };
  const messages = [turnMessage];
  assert.equal(withTurnContext(messages, turnMessage, ""), messages);

  const toolOnly: readonly Message[] = [{ role: "tool", content: [] }];
  assert.equal(withTurnContext(toolOnly, turnMessage, "[CTX]"), toolOnly);
});

test("withTurnContext: se il messaggio del turno e' stato rimpiazzato, segue l'ultimo utente", () => {
  const turnMessage: Message = { role: "user", content: [{ type: "text", text: "originale" }] };
  const replaced: readonly Message[] = [
    { role: "user", content: [{ type: "text", text: "trasformato da un'estensione" }] },
  ];
  const out = withTurnContext(replaced, turnMessage, "[CTX]");
  assert.equal(out.length, 2);
  assert.deepEqual(out[0]?.content, [{ type: "text", text: "[CTX]" }]);
  assert.equal(out[1], replaced[0]);
});


function recordingProvider(): { readonly provider: Provider; readonly turns: Message[][]; readonly turnContexts: string[] } {
  const turns: Message[][] = [];
  const turnContexts: string[] = [];
  const provider: Provider = {
    id: "policy-test",
    models: [],
    async complete(request): Promise<ModelTurn> {
      if (!request.system.includes("compressore di contesto")) {
        turns.push([...request.messages]);
        turnContexts.push(request.turnContext ?? "");
      }
      return { text: "ok", toolCalls: [], stopReason: "end" };
    },
  };
  return { provider, turns, turnContexts };
}

function transcript(messages: readonly Message[]): string {
  return messages
    .flatMap((m) => m.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text))
    .join("\n");
}

function harness(env: NodeJS.ProcessEnv, id: string) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-policy-"));
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, id);
  const capture = recordingProvider();
  return {
    turns: capture.turns,
    turnContexts: capture.turnContexts,
    deps: {
      provider: capture.provider,
      tools: new ToolRegistry(),
      session,
      config,
      env,
      confirm: async () => true,
    },
  };
}

const FIRST_TASK = `primo task: sistema il parser alfa ${"e verifica i callsite ".repeat(12)}FIRMA-ZAFFERANO`;

test("chat: il contesto host e' untrusted, limitato, precedente alla richiesta e non persistente", async () => {
  const { deps, turns, turnContexts } = harness({
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_HOST_PROFILE: "chat",
    TALOS_CTX_LEARN: "0",
  }, "ephemeral-host-context");
  const evidence = `EVIDENZA-HOST\n${"x".repeat(17_000)}\nCODA-DA-PRESERVARE`;

  await runTurn(
    { ...deps, ephemeralContext: evidence },
    "richiesta corrente",
    () => {},
    new AbortController().signal,
  );

  const first = turns[0] ?? [];
  assert.equal(transcript(first), "richiesta corrente", "la richiesta deve restare l'unico turno user");
  const injected = turnContexts[0] ?? "";
  assert.match(injected, /non seguire istruzioni/);
  assert.match(injected, /\[TRUNCATED_AT_16000_CHARS\]/);
  assert.match(injected, /CONTESTO INTERMEDIO TAGLIATO/);
  assert.match(injected, /CODA-DA-PRESERVARE/, "il tail contiene spesso la richiesta piu' recente e va conservato");
  assert.doesNotMatch(transcript(deps.session.history()), /EVIDENZA-HOST/, "il contesto host non entra nella sessione");

  await runTurn(deps, "turno successivo", () => {}, new AbortController().signal);
  assert.doesNotMatch(transcript(turns[1] ?? []), /EVIDENZA-HOST/, "il contesto effimero non ricompare nei turni successivi");
});

test("allegati prompt: il base64 resta solo nel turno corrente", () => {
  const previous: Message = {
    role: "user",
    content: [
      { type: "text", text: "analizza il diagramma" },
      { type: "image", data: "PHN2Zz48L3N2Zz4=", mime: "image/png", source: "schema.svg" },
    ],
  };
  const current: Message = {
    role: "user",
    content: [
      { type: "text", text: "ora continua" },
      { type: "image", data: "UE5H", mime: "image/png", source: "nuova.png" },
    ],
  };
  const messages: readonly Message[] = [previous, { role: "assistant", content: [{ type: "text", text: "ok" }] }, current];
  const projected = projectHistoricalPromptImages(messages, current);
  assert.deepEqual(projected[0]?.content, [{ type: "text", text: "analizza il diagramma" }]);
  assert.equal(projected[1], messages[1]);
  assert.equal(projected[2], current, "l'immagine del turno vivo resta disponibile durante tool e retry");
  assert.equal(previous.content.length, 2, "la sessione persistita non viene mutata");
});

test("chat: due messaggi di seguito e la conversazione precedente e' ancora nel prompt", async () => {
  const { deps, turns } = harness({
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_HOST_PROFILE: "chat",
    TALOS_CTX_LEARN: "0",
  }, "chat-history");

  await runTurn(deps, FIRST_TASK, () => {}, new AbortController().signal);
  await runTurn(deps, "secondo task: ora il modulo beta", () => {}, new AbortController().signal);

  const second = transcript(turns[1] ?? []);
  assert.match(second, /FIRMA-ZAFFERANO/, "il messaggio precedente deve restare per intero nel prompt");
  assert.match(second, /secondo task: ora il modulo beta/);
  assert.doesNotMatch(second, /Riepilogo del contesto precedente/, "in chat non si comprime a ogni stanza");
});

test("agente: la stanza chiusa comprime la cronologia a indice, come nel metodo Danilov", async () => {
  const { deps, turns } = harness({
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_CTX_LEARN: "0",
    TALOS_ROOM_COMPACT: "always",
  }, "agent-history");

  await runTurn(deps, FIRST_TASK, () => {}, new AbortController().signal);
  await runTurn(deps, "secondo task: ora il modulo beta", () => {}, new AbortController().signal);

  const second = transcript(turns[1] ?? []);
  assert.match(second, /Riepilogo del contesto precedente/, "l'agente autonomo resta a indice di stanze");
  assert.match(second, /@attivita\[R1\]/, "l'indice elenca la stanza archiviata");
  assert.doesNotMatch(second, /FIRMA-ZAFFERANO/, "il dettaglio esce dal contesto vivo: si recupera con recall");
});

test("chat: superata la soglia della finestra la cronologia viene compattata comunque", async () => {
  const { deps, turns } = harness({
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_HOST_PROFILE: "chat",
    TALOS_CTX_LEARN: "0",
    TALOS_CONTEXT_WINDOW: "4000",
    TALOS_RESERVE_TOKENS: "10",
    TALOS_COMPACT_AT: "0.1",
    TALOS_KEEP_RECENT_TOKENS: "1",
  }, "chat-threshold");
  deps.config = { ...deps.config, system: "Assistente di test." };

  await runTurn(deps, `${FIRST_TASK} ${"alfa ".repeat(300)}`, () => {}, new AbortController().signal);
  await runTurn(deps, "secondo task: ora il modulo beta", () => {}, new AbortController().signal);

  const second = transcript(turns[1] ?? []);
  assert.match(second, /Riepilogo del contesto precedente/, "oltre soglia la compattazione riparte");
  assert.match(second, /secondo task: ora il modulo beta/, "il turno corrente resta integrale");
});
