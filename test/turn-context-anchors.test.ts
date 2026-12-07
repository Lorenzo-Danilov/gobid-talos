import { test } from "node:test";
import assert from "node:assert/strict";
import { TurnContextAnchors, anchoredTurnContext, turnContextAnchorsFor } from "../src/core/turn-context-anchors.js";
import { claudePrompt } from "../src/providers/anthropic.js";
import type { CompletionRequest, Message } from "../src/core/types.js";

const user = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const call = (id: string): Message => ({ role: "assistant", content: [{ type: "tool_call", id, name: "bash", input: { command: "ls" } }] });
const result = (id: string): Message => ({ role: "tool", content: [{ type: "tool_result", callId: id, output: "ok", isError: false }] });

function request(messages: readonly Message[], turnContext?: string): CompletionRequest {
  return { model: "claude-opus-5-5", system: "sistema", messages, tools: [], maxTokens: 1000, signal: new AbortController().signal,
    ...(turnContext ? { turnContext } : {}) } as CompletionRequest;
}

test("il contesto entra una volta sul messaggio che apre il turno e solo i blocchi nuovi si aggiungono dopo", () => {
  const anchors = new TurnContextAnchors();
  const first = anchors.place([user("prima"), user("fai X")], ["OBIETTIVO", "PIANO v1"])!;
  assert.match(JSON.stringify(first[1]), /TALOS_TURN_CONTEXT[^]*OBIETTIVO[^]*PIANO v1/);
  const second = anchors.place([user("prima"), user("fai X"), call("a"), result("a")], ["OBIETTIVO", "PIANO v1"])!;
  assert.deepEqual(second[1], first[1], "la nota del turno resta identica e nello stesso punto");
  assert.equal(second[3]!.content.length, 1, "nessun aggiornamento se il contesto non cambia");
  const third = anchors.place([user("prima"), user("fai X"), call("a"), result("a"), call("b"), result("b")], ["OBIETTIVO", "PIANO v2"])!;
  const update = JSON.stringify(third[5]);
  assert.match(update, /TALOS_CONTEXT_UPDATE[^]*PIANO v2/);
  assert.doesNotMatch(update, /OBIETTIVO/, "solo i blocchi nuovi");
  assert.deepEqual(third[1], first[1]);
});

test("con Anthropic la richiesta successiva estende quella precedente: niente contesto variabile in coda", () => {
  const anchors = new TurnContextAnchors();
  const turn1 = anchors.place([user("fai X")], ["CONTESTO A"])!;
  const turn2 = anchors.place([user("fai X"), call("a"), result("a")], ["CONTESTO B"])!;
  const p1 = claudePrompt(request(turn1, "guardia solo per questa richiesta")), p2 = claudePrompt(request(turn2));
  const strip = (messages: unknown[]) => JSON.parse(JSON.stringify(messages).replace(/,"cache_control":\{[^}]*\}/g, "")) as { role: string }[];
  const m1 = strip(p1.messages).filter(m => m.role !== "system"), m2 = strip(p2.messages);
  assert.deepEqual(m2.slice(0, m1.length), m1, "il prefisso della prima richiesta si ritrova intero nella seconda");
  assert.doesNotMatch(JSON.stringify(p2.messages.at(-1)), /TALOS_LIVE_TURN_CONTEXT/);
});

test("senza messaggio utente o strumento in coda si torna al percorso classico; la variabile spegne l'aggancio", () => {
  assert.equal(new TurnContextAnchors().place([user("x"), call("a")], ["C"]), null);
  assert.equal(anchoredTurnContext("claude-code", {}), true);
  assert.equal(anchoredTurnContext("claude-code", { TALOS_TURN_CONTEXT_ANCHORED: "0" }), false);
  assert.equal(anchoredTurnContext("openrouter", {}), false);
});

test("se la cronologia si accorcia (compattazione) il contesto riparte intero", () => {
  const anchors = new TurnContextAnchors();
  anchors.place([user("a"), user("b"), call("x"), result("x")], ["C1"]);
  const after = anchors.place([user("riassunto")], ["C1"])!;
  assert.match(JSON.stringify(after[0]), /TALOS_TURN_CONTEXT[^]*C1/);
});

test("al turno dopo le note del turno precedente restano: la prima richiesta estende per intero l'ultima del turno prima", () => {
  const session = {};
  const anchors = turnContextAnchorsFor(session);
  const assistant = (text: string): Message => ({ role: "assistant", content: [{ type: "text", text }] });
  const turn1 = [user("fai X"), call("a"), result("a")];
  const lastOfTurn1 = anchors.place(turn1, ["OBIETTIVO X", "PIANO"])!;
  const turn2 = [...turn1, assistant("fatto"), user("ora Y")];
  const firstOfTurn2 = turnContextAnchorsFor(session).place(turn2, ["OBIETTIVO Y", "PIANO"])!;
  assert.deepEqual(firstOfTurn2.slice(0, lastOfTurn1.length), lastOfTurn1, "le note del turno 1 sono ancora al loro posto");
  const update = JSON.stringify(firstOfTurn2.at(-1));
  assert.match(update, /TALOS_CONTEXT_UPDATE[^]*sostituiscono[^]*OBIETTIVO Y/);
  assert.doesNotMatch(update, /PIANO/, "i blocchi invariati non si ripetono");
  assert.notEqual(turnContextAnchorsFor({}), anchors, "una sessione nuova parte senza note");
});

test("se un messaggio viene inserito prima di una nota le posizioni ripartono da zero", () => {
  const anchors = new TurnContextAnchors();
  anchors.place([user("a"), user("b")], ["C"]);
  const shifted = anchors.place([user("a"), user("evento"), user("b")], ["C"])!;
  assert.equal(shifted.filter(m => JSON.stringify(m).includes("TALOS_TURN_CONTEXT")).length, 1);
  assert.match(JSON.stringify(shifted.at(-1)), /TALOS_TURN_CONTEXT/);
});
