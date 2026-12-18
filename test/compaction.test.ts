import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { estimateMessagesTokens, estimateToolDefinitionTokens, contextWindowFor, shouldCompact, planCompaction, protectedExcerpts, repairInstructions, summarizeMessages, verifySummary, withProtectedExcerpts, DEFAULT_COMPACTION } from "../src/core/compaction.js";
import { Session } from "../src/core/session.js";
import type { Message, Provider } from "../src/core/types.js";
import { estimateTokens } from "../src/core/token-estimate.js";

function userMsg(text: string): Message {
  return { role: "user", content: [{ type: "text", text }] };
}
function asstMsg(text: string): Message {
  return { role: "assistant", content: [{ type: "text", text }] };
}

test("estimateTokens: ~4 caratteri per token", () => {
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("a".repeat(40)), 10);
});

test("contextWindowFor: per famiglia di modello", () => {
  assert.equal(contextWindowFor("anthropic/claude-fable-5"), 1_000_000);
  assert.equal(contextWindowFor("anthropic/claude-opus-5"), 1_000_000);
  assert.equal(contextWindowFor("anthropic/claude-sonnet-5"), 1_000_000);
  assert.equal(contextWindowFor("anthropic/claude-sonnet-4-6"), 1_000_000);
  assert.equal(contextWindowFor("anthropic/claude-3-5-haiku"), 200_000);
  assert.equal(contextWindowFor("openai/gpt-5.6-sol"), 1_050_000);
  assert.equal(contextWindowFor("openai/gpt-5.6-terra"), 1_050_000);
  assert.equal(contextWindowFor("openai/gpt-5.6-luna"), 1_050_000);
  assert.equal(contextWindowFor("openai/gpt-5-codex"), 272_000);
  assert.equal(contextWindowFor("google/gemini-2.5"), 1_000_000);
});

test("shouldCompact: oltre window - reserve", () => {
  assert.equal(shouldCompact(190_000, 200_000, 16_384), true);
  assert.equal(shouldCompact(100_000, 200_000, 16_384), false);
});

test("planCompaction: taglia a confine di turno (user) mantenendo i recenti", () => {
  const messages: Message[] = [
    userMsg("a".repeat(400)),
    asstMsg("b".repeat(400)),
    userMsg("c".repeat(400)),
    asstMsg("d".repeat(40)),
  ];
  const plan = planCompaction(messages, 50);
  assert.ok(plan);
  assert.ok(plan!.cutIndex > 0 && plan!.cutIndex < messages.length);
  assert.equal(messages[plan!.cutIndex]?.role, "user");
  assert.ok(plan!.toSummarize.length > 0);
  assert.ok(plan!.toKeep.length > 0);
});

test("planCompaction: pochi messaggi -> null", () => {
  assert.equal(planCompaction([userMsg("x")], 10), null);
});

test("planCompaction: un turno lungo conserva interi i batch tool call/result", () => {
  for (const resultRole of ["tool", "user"] as const) {
    const messages: Message[] = [
      userMsg("analizza il progetto"),
      { role: "assistant", content: [
        { type: "tool_call", id: "a", name: "read_file", input: {} },
        { type: "tool_call", id: "b", name: "read_file", input: {} },
      ] },
      { role: resultRole, content: [{ type: "tool_result", callId: "a", output: "primo file", isError: false }] },
      { role: resultRole, content: [{ type: "tool_result", callId: "b", output: "secondo file", isError: false }] },
    ];
    const plan = planCompaction(messages, 1);
    assert.ok(plan);
    assert.equal(plan.cutIndex, 1, "nessun risultato conservato deve perdere la chiamata originale");
    assert.equal(plan.toKeep.length, 3);
  }
});

test("planCompaction: anche le immagini occupano il budget recente", () => {
  const image = { type: "image" as const, mime: "image/png", data: "AA==" };
  for (const last of [
    { role: "user" as const, content: [image] },
    { role: "tool" as const, content: [{ type: "tool_result" as const, callId: "screenshot", output: "schermata", isError: false, media: [image] }] },
  ]) {
    const recent: Message[] = last.role === "user" ? [last] : [
      userMsg("ispeziona la pagina"),
      { role: "assistant", content: [{ type: "tool_call", id: "screenshot", name: "screenshot", input: {} }] },
      last,
    ];
    const plan = planCompaction([userMsg("prima"), asstMsg("risposta"), ...recent], 1_000);
    assert.ok(plan, "l'immagine da sola supera il budget: il turno vecchio si puo' riassumere");
    assert.equal(plan.cutIndex, 2);
  }
});

test("estimateMessagesTokens: somma con overhead per messaggio", () => {
  const total = estimateMessagesTokens([userMsg("abcd"), asstMsg("abcd")]);
  assert.equal(total, (1 + 4) * 2);
});

test("estimateMessagesTokens: una cronologia allungata rilegge solo i messaggi nuovi", () => {
  let reads = 0;
  const counted: Message = { role: "user", content: [{ type: "text", get text() { reads += 1; return "abcdefgh"; } }] };
  const before = estimateMessagesTokens([counted]);
  const after = estimateMessagesTokens([counted, asstMsg("abcd")]);
  assert.equal(reads, 1);
  assert.equal(after, before + 1 + 4);
  const replaced: Message = { ...counted, content: [{ type: "text", text: "abcdefghabcdefgh" }] };
  assert.equal(estimateMessagesTokens([replaced]), 4 + 4);
});

test("estimateToolDefinitionTokens: include gli schemi tool nella stima locale", () => {
  const tokens = estimateToolDefinitionTokens([{ name: "read_file", description: "legge un file", schema: { type: "object" } }]);
  assert.ok(tokens > 0);
  assert.equal(estimateToolDefinitionTokens([]), 0);
});

test("Session.compact: history sostituisce il prefisso col riassunto", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-sess-`);
  const s = Session.create(dir, "t1");
  s.append(userMsg("primo"));
  s.append(asstMsg("risposta1"));
  const keep = s.append(userMsg("secondo"));
  s.append(asstMsg("risposta2"));
  s.compact("RIASSUNTO", keep.id, 1234);
  const hist = s.history();
  assert.equal(hist.length, 3);
  assert.match((hist[0]?.content[0] as { text: string }).text, /RIASSUNTO/);
  assert.equal((hist[1]?.content[0] as { text: string }).text, "secondo");
});

test("Session.compact: round-trip su load", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-sess-`);
  const s = Session.create(dir, "t2");
  s.append(userMsg("a"));
  const keep = s.append(userMsg("b"));
  s.append(asstMsg("c"));
  s.compact("SUM", keep.id, 10);
  const reloaded = Session.load(dir, "t2");
  assert.equal(reloaded.lastCompaction?.summary, "SUM");
  assert.match((reloaded.history()[0]?.content[0] as { text: string }).text, /SUM/);
});

test("Session.commonAncestor e branchMessages", () => {
  const dir = mkdtempSync(`${tmpdir()}/talos-sess-`);
  const s = Session.create(dir, "t3");
  const root = s.append(userMsg("root"));
  const a = s.append(asstMsg("ramo-a"));
  s.checkout(root.id);
  const b = s.append(asstMsg("ramo-b"));
  assert.equal(s.commonAncestor(a.id, b.id), root.id);
  const abandoned = s.branchMessages(a.id, root.id);
  assert.equal(abandoned.length, 1);
  assert.equal((abandoned[0]?.content[0] as { text: string }).text, "ramo-a");
});

test("DEFAULT_COMPACTION: valori di default", () => {
  assert.equal(DEFAULT_COMPACTION.enabled, true);
  assert.equal(DEFAULT_COMPACTION.reserveTokens, 16_384);
  assert.equal(DEFAULT_COMPACTION.keepRecentTokens, 20_000);
});

test("contextWindowFor: opus/sonnet 4.x = 1M, claude pre-4 = 200k, override", () => {
  assert.equal(contextWindowFor("claude-opus-4-8"), 1_000_000);
  assert.equal(contextWindowFor("claude-3-5-sonnet"), 200_000);
  assert.equal(contextWindowFor("claude-opus-4-8", 500_000), 500_000);
  assert.equal(contextWindowFor("claude-opus-4-8-1m"), 1_000_000);
  assert.equal(contextWindowFor("gpt-5-codex"), 272_000);
});

test("verifySummary: elenca solo le ancore davvero assenti", () => {
  const summary = "@goal[T3]: sistemare il refresh token\n@stato: parseConfig aggiornato";
  assert.deepEqual([...verifySummary(summary, ["T3", "parseConfig"])], []);
  assert.deepEqual([...verifySummary(summary, ["T3", "lockout", "totp"])], ["lockout", "totp"]);
  assert.deepEqual([...verifySummary(summary, ["PARSECONFIG", " ", ""])], []);
});

test("verifySummary: considera anche i messaggi recenti che restano live", () => {
  const recent = [userMsg("continua il lavoro su parseConfig")];
  assert.deepEqual([...verifySummary("riassunto senza simboli", ["parseConfig", "totp"], recent)], ["totp"]);
});

test("protectedExcerpts: pesca l'ULTIMA riga che nomina l'ancora", () => {
  const messages: Message[] = [
    userMsg("parseConfig accetta un path"),
    asstMsg("ho cambiato parseConfig: ora accetta anche un buffer"),
    asstMsg("altro lavoro non correlato"),
  ];
  const excerpts = protectedExcerpts(messages, ["parseConfig"]);
  assert.equal(excerpts.length, 1);
  assert.match(excerpts[0] ?? "", /@ancora\[parseConfig\]/);
  assert.match(excerpts[0] ?? "", /anche un buffer/);
  const orphan = protectedExcerpts(messages, ["totp"]);
  assert.match(orphan[0] ?? "", /nessun dettaglio/);
});

test("protectedExcerpts: rispetta il tetto di caratteri", () => {
  const messages: Message[] = [asstMsg("alfa e beta e gamma")];
  const excerpts = protectedExcerpts(messages, ["alfa", "beta", "gamma"], 60);
  assert.ok(excerpts.length < 3, "il tetto deve tagliare le ancore in eccesso");
  assert.ok(excerpts.join("\n").length <= 60);
});

test("withProtectedExcerpts: innesta in coda senza toccare il riassunto", () => {
  assert.equal(withProtectedExcerpts("riassunto", []), "riassunto");
  const grafted = withProtectedExcerpts("riassunto", ["@ancora[x]: dettaglio"]);
  assert.match(grafted, /^riassunto/);
  assert.match(grafted, /ANCORE PRESERVATE/);
  assert.match(grafted, /@ancora\[x\]: dettaglio/);
});

test("repairInstructions: nomina cio' che manca e conserva le istruzioni utente", () => {
  assert.match(repairInstructions(["T3", "totp"]), /T3, totp/);
  const withBase = repairInstructions(["T3"], "tieni i comandi bash");
  assert.match(withBase, /^tieni i comandi bash/m);
  assert.match(withBase, /T3/);
});

test("summarizeMessages: il contratto conserva stato operativo senza inventare", async () => {
  let system = "";
  const provider: Provider = {
    id: "summary-contract",
    models: ["model"],
    async complete(request) {
      system = request.system;
      return { text: "  @goal[current]: correggere OAuth  ", toolCalls: [], stopReason: "end" };
    },
  };

  const summary = await summarizeMessages(provider, [userMsg("correggi OAuth")], {
    model: "model",
    maxTokens: 1_000,
    signal: new AbortController().signal,
  });

  assert.equal(summary, "@goal[current]: correggere OAuth");
  assert.match(system, /obiettivo corrente e sue revisioni esplicite/);
  assert.match(system, /lavoro completato, solo con evidenze concrete/);
  assert.match(system, /@stato\[pending\]/);
  assert.match(system, /@blocker/);
  assert.match(system, /@vincolo\[user\]/);
  assert.match(system, /prossima azione esatta/);
  assert.match(system, /non trasformare intenzioni o tentativi in lavoro completato/);
});

test("summarizeMessages: rifiuta testo non terminale da error o max_tokens", async () => {
  for (const stopReason of ["error", "max_tokens"] as const) {
    const provider: Provider = {
      id: `summary-${stopReason}`,
      models: ["model"],
      async complete() {
        return { text: "RIASSUNTO PARZIALE", toolCalls: [], stopReason };
      },
    };
    const summary = await summarizeMessages(provider, [userMsg("stato importante")], {
      model: "model",
      maxTokens: 1_000,
      signal: new AbortController().signal,
    });
    assert.equal(summary, "", `${stopReason} non deve produrre un riassunto applicabile`);
  }
});

test("summarizeMessages: se la risposta non contiene il riassunto lo richiede una volta", async () => {
  const prompts: string[] = [];
  const replies = ["", "@goal[current]: riassunto"];
  const provider: Provider = {
    id: "summary-retry",
    models: ["model"],
    async complete(request) {
      const part = request.messages[0]!.content[0]!;
      prompts.push(part.type === "text" ? part.text : "");
      return { text: replies[prompts.length - 1] ?? "", toolCalls: [], stopReason: "end" };
    },
  };
  const summary = await summarizeMessages(provider, [userMsg("x")], { model: "model", maxTokens: 100, signal: new AbortController().signal });
  assert.equal(summary, "@goal[current]: riassunto");
  assert.equal(prompts.length, 2);
  assert.match(prompts[1]!, /non conteneva il riassunto/);
});

test("summarizeMessages: dopo due risposte senza riassunto la compattazione fallisce", async () => {
  let calls = 0;
  const provider: Provider = {
    id: "summary-empty",
    models: ["model"],
    async complete() { calls++; return { text: "parziale", toolCalls: [], stopReason: "max_tokens" }; },
  };
  const summary = await summarizeMessages(provider, [userMsg("x")], { model: "model", maxTokens: 100, signal: new AbortController().signal });
  assert.equal(summary, "");
  assert.equal(calls, 2);
});
