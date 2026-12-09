import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TurnContextAnchors, anchorStatePath, blockDelta, anchoredTurnContext, turnContextAnchorsFor } from "../src/core/turn-context-anchors.js";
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
  assert.match(update, /TALOS_CONTEXT_UPDATE[^]*aggiornano[^]*OBIETTIVO Y/);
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

test("le note ancorate sopravvivono alla ripresa della sessione e il prefisso resta identico", () => {
  const dir = mkdtempSync(join(tmpdir(), "anchors-"));
  try {
    const session = { id: "s-resume", directory: dir };
    const turn1 = [user("fai X"), call("a"), result("a")];
    const first = turnContextAnchorsFor(session).place(turn1, ["OBIETTIVO"])!;
    assert.ok(existsSync(anchorStatePath(session)!));
    const resumed = { id: "s-resume", directory: dir };
    const turn2 = [...turn1, user("poi Y")];
    const second = turnContextAnchorsFor(resumed).place(turn2, ["OBIETTIVO", "NUOVO"])!;
    assert.deepEqual(second.slice(0, first.length), first, "la nota del primo processo resta nello stesso punto");
    assert.match(JSON.stringify(second[3]), /TALOS_CONTEXT_UPDATE[^]*NUOVO/);
    assert.doesNotMatch(JSON.stringify(second[3]), /OBIETTIVO/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("uno stato salvato illeggibile o di un'altra storia viene ignorato", () => {
  const dir = mkdtempSync(join(tmpdir(), "anchors-"));
  try {
    writeFileSync(join(dir, "s-bad.anchors.json"), "{rotto");
    const placed = turnContextAnchorsFor({ id: "s-bad", directory: dir }).place([user("ciao")], ["CTX"])!;
    assert.match(JSON.stringify(placed[0]), /TALOS_TURN_CONTEXT[^]*CTX/);
    const other = new TurnContextAnchors({ notes: [{ index: 0, mark: "user|1|t:5:altro", text: "vecchia" }], sent: ["CTX"], length: 1 });
    const fresh = other.place([user("ciao")], ["CTX"])!;
    assert.doesNotMatch(JSON.stringify(fresh), /vecchia/);
    assert.equal(anchorStatePath({ id: "../fuori", directory: dir }), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("gli aggiornamenti mandano solo le righe nuove o cambiate di un blocco gia' inviato", () => {
  const fabric = (focus: string) => `[CONTEXT_FABRIC]\nINDICE\n1 = epoch\n\n@epoch[1]: missione="X"\n@lane[working]: focus="${focus}"\nOUTPUT: continua la missione.`;
  const goal = (...revisions: string[]) => ["[TALOS_GOAL_CONTRACT]", "@obiettivo[corrente]: X", ...revisions.map((r, i) => `@revisione[t${i + 2}]: ${r}`), "[/TALOS_GOAL_CONTRACT]"].join("\n");
  const anchors = new TurnContextAnchors();
  anchors.place([user("X")], [fabric("a"), goal()]);
  const placed = anchors.place([user("X"), call("a"), result("a"), user("Y")], [fabric("a, b"), goal("Y")])!;
  const update = placed[3]!.content.at(-1)!;
  const text = update.type === "text" ? update.text : "";
  assert.match(text, /\[CONTEXT_FABRIC\]\n@lane\[working\]: focus="a, b"/);
  assert.match(text, /\[TALOS_GOAL_CONTRACT\]\n@revisione\[t2\]: Y/);
  assert.doesNotMatch(text, /INDICE|OUTPUT: continua|@obiettivo|@epoch/);
});

test("se una riga precedente sparisce il blocco torna intero", () => {
  assert.equal(blockDelta("[A]\n@x[1]: uno\nriga fissa", "[A]\n@x[1]: due\nriga fissa"), "[A]\n@x[1]: due");
  assert.equal(blockDelta("[A]\n@x[1]: uno\n\n[B]\n@y[1]: a\n[/B]", "[A]\n@x[1]: uno\n\n[B]\n@y[1]: a\n@y[2]: b\n[/B]"), "[B]\n@y[2]: b", "ogni riga resta sotto la propria sezione");
  assert.equal(blockDelta("[A]\n@x[1]: uno\n\n[B]\n@y[1]: a", "[A]\n@x[1]: uno"), undefined);
  assert.equal(blockDelta("[G]\n@obiettivo[c]: X\n@revisione[t2]: a\n@revisione[t3]: b", "[G]\n@obiettivo[c]: X\n@revisione[t3]: b\n@revisione[t4]: c"), "[G]\n@revisione[t4]: c", "una finestra che scorre non rimanda il blocco intero");
  assert.equal(blockDelta("[G]\n@obiettivo[c]: X\n@pin[1]: p", "[G]\n@obiettivo[c]: X"), undefined, "una famiglia sparita del tutto rimanda il blocco");
  assert.equal(blockDelta("[A]\n@x[1]: uno\nriga tolta", "[A]\n@x[1]: uno"), undefined);
  assert.equal(blockDelta("[A]\n@x[1]: uno", "[B]\n@x[1]: uno"), undefined);
  assert.equal(blockDelta("testo libero", "testo libero 2"), undefined);
});

test("la spiegazione degli aggiornamenti compare una sola volta per sessione", () => {
  const anchors = new TurnContextAnchors();
  let history = [user("t1")];
  anchors.place(history, ["[A]\n@x[1]: 1"]);
  const texts: string[] = [];
  for (const turn of [2, 3, 4]) {
    history = [...history, call(`c${turn}`), result(`c${turn}`), user(`t${turn}`)];
    const placed = anchors.place(history, [`[A]\n@x[1]: ${turn}`])!;
    const last = placed.at(-1)!.content.at(-1)!;
    texts.push(last.type === "text" ? last.text : "");
  }
  assert.match(texts[0]!, /aggiornano quelli con lo stesso nome/);
  for (const text of texts.slice(1)) {
    assert.doesNotMatch(text, /aggiornano quelli con lo stesso nome/);
    assert.match(text, /^\[TALOS_CONTEXT_UPDATE\]\n\[A\]\n@x\[1\]: \d/);
  }
});
