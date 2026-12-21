import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../../../src/providers/anthropic.js";
const { claudePrompt, toAnthropicMessages, normalizeToolPairing } = A;
const endWithUserTurn: any = (A as any).endWithUserTurn ?? ((m: unknown[]) => m);
const canAppendConversationSystem: any = (A as any).canAppendConversationSystem ?? (() => false);
import type { CompletionRequest, Message, ContentPart } from "../../../src/core/types.js";

type Blk = Record<string, any>;
type Msg = { role: string; content: Blk[] };

const OPUS_INLINE = "claude-opus-4-8";
const SONNET = "claude-sonnet-4-5";

function req(messages: Message[], extra: Partial<CompletionRequest> = {}): CompletionRequest {
  return { system: "sys", messages, tools: [], model: SONNET, maxTokens: 1000, signal: new AbortController().signal, ...extra } as CompletionRequest;
}
const u = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const a = (...content: ContentPart[]): Message => ({ role: "assistant", content });
const at = (text: string): ContentPart => ({ type: "text", text });
const call = (id: string): ContentPart => ({ type: "tool_call", id, name: "bash", input: {} } as ContentPart);
const res = (id: string, output = "ok", isError = false): Message => ({ role: "tool", content: [{ type: "tool_result", callId: id, output, isError } as ContentPart] });

function violations(system: unknown[], messages: unknown[], opts: { allowTrailingSystem?: boolean } = {}): string[] {
  const v: string[] = [];
  const ms = messages as Msg[];
  if (!ms.length) v.push("nessun messaggio");
  let cc = (system as Blk[]).filter((b) => b.cache_control).length;
  const ids = new Set<string>();
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i]!;
    if (!Array.isArray(m.content) || !m.content.length) v.push(`msg ${i} (${m.role}) con content vuoto`);
    for (const b of m.content ?? []) {
      if (b.cache_control) cc++;
      if (b.type === "text" && !String(b.text).trim()) v.push(`msg ${i}: blocco text vuoto/whitespace`);
      if (b.type === "tool_use") { if (ids.has(b.id)) v.push(`tool_use id duplicato ${b.id}`); ids.add(b.id); }
    }
    if (m.role === "system") {
      if (ms[i - 1]?.role !== "user") v.push(`msg ${i}: system non dopo user`);
      continue;
    }
    const uses = m.role === "assistant" ? m.content.filter((b) => b.type === "tool_use").map((b) => b.id) : [];
    if (uses.length) {
      const next = ms[i + 1];
      const got = next?.role === "user" ? next.content.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id) : [];
      for (const id of uses) if (!got.includes(id)) v.push(`tool_use ${id} senza tool_result subito dopo`);
    }
    if (m.role === "user") {
      const trs = m.content.filter((b) => b.type === "tool_result");
      const seen = new Set<string>();
      for (const t of trs) { if (seen.has(t.tool_use_id)) v.push(`tool_result duplicato ${t.tool_use_id}`); seen.add(t.tool_use_id); }
      const prevUses = ms[i - 1]?.role === "assistant" ? ms[i - 1]!.content.filter((b) => b.type === "tool_use").map((b) => b.id) : [];
      for (const t of trs) if (!prevUses.includes(t.tool_use_id)) v.push(`tool_result orfano ${t.tool_use_id}`);
      const firstNon = m.content.findIndex((b) => b.type !== "tool_result");
      if (firstNon >= 0 && m.content.slice(firstNon).some((b) => b.type === "tool_result")) v.push(`msg ${i}: tool_result dopo un blocco non tool_result`);
      for (const t of trs) if (t.is_error === true && (t.content === "" || (Array.isArray(t.content) && !t.content.length))) v.push(`tool_result is_error con content vuoto`);
    }
  }
  const last = ms[ms.length - 1];
  if (last && last.role !== "user" && !(opts.allowTrailingSystem && last.role === "system")) v.push(`ultimo messaggio ${last.role}, non user`);
  if (cc > 4) v.push(`${cc} cache_control (max 4)`);
  return v;
}
const check = (r: CompletionRequest, ttl?: "5m" | "1h") => { const p = claudePrompt(r, ttl); return violations(p.system, p.messages, { allowTrailingSystem: true }); };

test("base: conversazione normale valida", () => {
  assert.deepEqual(check(req([u("a"), a(at("b")), u("c")])), []);
});

test("assistant interrotto a meta': termina con user (endWithUserTurn)", () => {
  assert.deepEqual(check(req([u("a"), a(at("parziale"))])), []);
});

test("assistant solo tool_use senza risultato in coda", () => {
  assert.deepEqual(check(req([u("a"), a(call("t1"))])), []);
});

test("tool_use interrotto + testo nello stesso assistant", () => {
  assert.deepEqual(check(req([u("a"), a(at("scrivo"), call("t1"), at("altro"))])), []);
});

test("tool_use interrotto seguito da un nuovo prompt utente", () => {
  assert.deepEqual(check(req([u("a"), a(call("t1")), u("ripeti")])), []);
});

test("due assistant di fila", () => {
  assert.deepEqual(check(req([u("a"), a(at("x")), a(at("y")), u("b")])), []);
  assert.deepEqual(check(req([u("a"), a(call("t1")), a(at("y"))])), []);
});

test("tool_result orfano a inizio storia / dopo user", () => {
  assert.deepEqual(check(req([res("zz"), u("a")])), []);
  assert.deepEqual(check(req([u("a"), res("zz")])), []);
});

test("history che inizia con un assistant", () => {
  const p = claudePrompt(req([a(at("x")), u("ciao")]));
  assert.equal((p.messages[0] as Msg).role, "user", "il primo messaggio deve essere user");
});

test("BUG?: tool_result duplicato per lo stesso id nello stesso turno", () => {
  const m: Message = { role: "tool", content: [
    { type: "tool_result", callId: "t1", output: "1" } as ContentPart,
    { type: "tool_result", callId: "t1", output: "2" } as ContentPart,
  ] };
  assert.deepEqual(check(req([u("a"), a(call("t1")), m, u("x")])), []);
});

test("BUG?: tool_result in due messaggi tool consecutivi (uno per tool_use)", () => {
  const p = check(req([u("a"), a(call("t1"), call("t2")), res("t1"), res("t2"), u("x")]));
  assert.deepEqual(p, []);
});

test("BUG?: user con testo PRIMA del tool_result (ordine dei blocchi)", () => {
  const m: Message = { role: "user", content: [at("nota"), { type: "tool_result", callId: "t1", output: "o" } as ContentPart] };
  assert.deepEqual(check(req([u("a"), a(call("t1")), m])), []);
});

test("BUG?: assistant con content vuoto (senza nativeContent) in mezzo", () => {
  assert.deepEqual(check(req([u("a"), a(), u("b")])), []);
});

test("BUG?: assistant interrotto con solo whitespace", () => {
  assert.deepEqual(check(req([u("a"), a(at("  \n"))])), []);
});

test("BUG?: assistant con parte text vuota + tool_call", () => {
  assert.deepEqual(check(req([u("a"), a(at(""), call("t1")), res("t1"), u("b")])), []);
});

test("BUG?: tool_result di errore con output vuoto", () => {
  assert.deepEqual(check(req([u("a"), a(call("t1")), res("t1", "", true), u("b")])), []);
});

test("BUG?: user senza contenuto", () => {
  assert.deepEqual(check(req([u("a"), { role: "user", content: [] }])), []);
});

test("BUG?: tool_use id duplicato in due assistant", () => {
  assert.deepEqual(check(req([u("a"), a(call("t1")), res("t1"), a(call("t1")), res("t1"), u("b")])), []);
});

test("tool_result orfano e' scartato, tool_use sintetizzato, nessun doppio", () => {
  const out = toAnthropicMessages(req([u("a"), a(call("t1")), res("t2")])) as Msg[];
  assert.deepEqual(violations([], out), ["ultimo messaggio user".replace("user", "user")].filter(() => false));
});

test("turnContext con modello inline: system solo dopo un user", () => {
  for (const msgs of [[u("a")], [u("a"), a(at("par"))], [u("a"), a(call("t1"))], [u("a"), a(at("x")), u("b"), a(at("par"))]]) {
    const p = claudePrompt(req(msgs, { model: OPUS_INLINE, turnContext: "CTX" }));
    assert.deepEqual(violations(p.system, p.messages, { allowTrailingSystem: true }), []);
    const all = JSON.stringify(p);
    assert.ok(all.includes("CTX"));
  }
});

test("turnContext con modello NON inline: va in system", () => {
  const p = claudePrompt(req([u("a"), a(at("par"))], { turnContext: "CTX" }));
  assert.ok(JSON.stringify(p.system).includes("CTX"));
  assert.deepEqual(violations(p.system, p.messages), []);
});

test("canAppendConversationSystem: lista vuota / ultimo non user", () => {
  assert.equal(canAppendConversationSystem([]), false);
  assert.equal(canAppendConversationSystem([{ role: "assistant" }]), false);
  assert.equal(canAppendConversationSystem([{ role: "system" }]), false);
  assert.equal(canAppendConversationSystem([{ role: "user" }]), true);
});

test("endWithUserTurn: idempotente, ultimo user invariato", () => {
  const m: unknown[] = [{ role: "user", content: [{ type: "text", text: "x" }] }];
  assert.equal(endWithUserTurn(m).length, 1);
  const m2: unknown[] = [{ role: "assistant", content: [] }];
  assert.equal(endWithUserTurn(endWithUserTurn(m2)).length, 2);
});

test("cache_control: mai oltre 4, anche con storia lunga e 1h", () => {
  const msgs: Message[] = [];
  for (let i = 0; i < 6; i++) { msgs.push(u("q" + i), a(at("r" + i), call("c" + i)), res("c" + i)); }
  msgs.push(u("fine"));
  for (const model of [SONNET, OPUS_INLINE]) assert.deepEqual(check(req(msgs, { model, turnContext: "C" }), "1h"), []);
});

test("cache_control: non muta la cronologia del chiamante", () => {
  const msgs = [u("a"), a(at("b")), u("c")];
  const snap = JSON.stringify(msgs);
  claudePrompt(req(msgs));
  assert.equal(JSON.stringify(msgs), snap);
});

test("cacheBlocks: ultimo messaggio non user -> throw", () => {
  const r = req([u("a"), a(at("b"))], { cacheBlocks: { system: [], prompt: [{ text: "b" }] } } as any);
  assert.throws(() => claudePrompt(r));
});

test("cacheBlocks: valido con tool storici e storia che finisce con tool_use interrotto", () => {
  const r = req([u("a"), a(call("t1")), u("pro\nmpt")], { cacheBlocks: { system: [{ text: "sys", cache: true }], prompt: [{ text: "pro", cache: true }, { text: "mpt" }] } } as any);
  assert.deepEqual(check(r), []);
});

test("cacheBlocks: prompt con blocco di testo vuoto -> richiesta con text vuoto", () => {
  const r = req([u("a"), a(at("b")), u("")], { cacheBlocks: { system: [{ text: "sys" }], prompt: [{ text: "", cache: true }] } } as any);
  assert.deepEqual(check(r), []);
});

test("cacheBlocks + turnContext inline", () => {
  const r = req([u("a"), a(at("b")), u("p")], { model: OPUS_INLINE, turnContext: "CTX", cacheBlocks: { system: [{ text: "sys", cache: true }], prompt: [{ text: "p", cache: true }] } } as any);
  assert.deepEqual(check(r), []);
});

test("fork: prefisso che finisce con assistant, suffisso user", () => {
  const prefix = [u("a"), a(at("parziale"))];
  const r = req([...prefix, u("fork")], { forkPrefix: { model: SONNET, system: "sys", turnContext: undefined, messages: prefix, tools: [], maxTokens: 10 } as any, toolChoice: "none" });
  assert.deepEqual(check(r), []);
});

test("fork: suffisso che finisce con assistant", () => {
  const prefix = [u("a"), a(at("x")), u("b")];
  const r = req([...prefix, a(at("parz"))], { forkPrefix: { model: SONNET, system: "sys", turnContext: undefined, messages: prefix, tools: [], maxTokens: 10 } as any, toolChoice: "none" });
  assert.deepEqual(check(r), []);
});

test("fork: prefisso con turnContext inline, il suffisso non deve finire dopo un system", () => {
  const prefix = [u("a"), a(at("x")), u("b")];
  const r = req([...prefix, u("fork")], { model: OPUS_INLINE, turnContext: "CTX", forkPrefix: { model: OPUS_INLINE, system: "sys", turnContext: "CTX", messages: prefix, tools: [], maxTokens: 10 } as any, toolChoice: "none" });
  const p = claudePrompt(r);
  assert.deepEqual(violations(p.system, p.messages, { allowTrailingSystem: true }), []);
  const roles = (p.messages as Msg[]).map((m) => m.role);
  assert.equal(roles[roles.length - 1], "user", roles.join(","));
});

test("fork: un tool_result nel suffisso che chiude un tool_use del prefisso non e' ammesso dal fork (prefisso completo)", () => {
  const prefix = [u("a"), a(call("t1")), res("t1"), a(at("fatto"))];
  const r = req([...prefix, u("fork")], { forkPrefix: { model: SONNET, system: "sys", turnContext: undefined, messages: prefix, tools: [], maxTokens: 10 } as any, toolChoice: "none" });
  assert.deepEqual(check(r), []);
});

test("nativeContent: digest non coincidente -> si usa content visibile", () => {
  const m: Message = { role: "assistant", content: [at("visibile")], nativeContent: { format: "anthropic", model: SONNET, contentDigest: "x", blocks: [{ type: "thinking", thinking: "t", signature: "s" }] } };
  const out = toAnthropicMessages(req([u("a"), m, u("b")])) as Msg[];
  assert.equal(out[1]!.content[0]!.type, "text");
});

test("nativeContent senza content e senza replay valido: messaggio scartato, due user di fila ok", () => {
  const m: Message = { role: "assistant", content: [], nativeContent: { format: "anthropic", model: "altro", contentDigest: "x", blocks: [] } };
  assert.deepEqual(check(req([u("a"), m, u("b")])), []);
});

test("normalizeToolPairing: input molto grande, performance lineare", () => {
  const msgs: Msg[] = [];
  for (let i = 0; i < 20000; i++) { msgs.push({ role: "assistant", content: [{ type: "tool_use", id: "i" + i, name: "b", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "i" + i, content: "o" }] }); }
  const t = Date.now();
  normalizeToolPairing(msgs as any);
  assert.ok(Date.now() - t < 2000);
});


test("fork + cacheBlocks nello snapshot del prefisso", () => {
  const prefix = [u("a"), a(at("x")), u("pro\nmpt")];
  const cb = { system: [{ text: "sys", cache: true }], prompt: [{ text: "pro", cache: true }, { text: "mpt" }] };
  const r = req([...prefix, a(at("risposta fork")), u("seguito")], { cacheBlocks: cb, forkPrefix: { model: SONNET, system: "sys", turnContext: undefined, messages: prefix, tools: [], maxTokens: 10, cacheBlocks: cb } as any, toolChoice: "none" } as any);
  assert.deepEqual(check(r), []);
});

test("fork: prefisso con tool_use pendente non e' un prefisso valido -> throw (non 400)", () => {
  const prefix = [u("a"), a(call("t1"))];
  const r = req([...prefix, u("fork")], { forkPrefix: { model: SONNET, system: "sys", turnContext: undefined, messages: prefix, tools: [], maxTokens: 10 } as any, toolChoice: "none" });
  assert.throws(() => claudePrompt(r));
});

test("fork: il suffisso che inizia con tool_result (orfano rispetto al prefisso) non deve sparire in silenzio", () => {
  const prefix = [u("a"), a(at("x")), u("b")];
  const r = req([...prefix, a(call("f1")), res("f1", "RISULTATO"), u("c")], { forkPrefix: { model: SONNET, system: "sys", turnContext: undefined, messages: prefix, tools: [], maxTokens: 10 } as any, toolChoice: "none" });
  const p = claudePrompt(r);
  assert.ok(JSON.stringify(p.messages).includes("RISULTATO"));
});

test("BUG: assistant con testo solo whitespace ('\\n\\n') prima di un tool_use (senza nativeContent): blocco text vuoto -> 400 'text content blocks must contain non-whitespace text'", () => {
  assert.deepEqual(check(req([u("a"), a(at("\n\n"), call("t1")), res("t1"), u("b")])), []);
});

test("fork con modello inline e suffisso vuoto: identico alla richiesta normale", () => {
  const messages = [u("a"), a(at("x")), u("b")];
  const base = { model: OPUS_INLINE, turnContext: "CTX" };
  const fork = claudePrompt(req(messages, { ...base, forkPrefix: { model: OPUS_INLINE, system: "sys", turnContext: "CTX", messages, tools: [], maxTokens: 10 } as any, toolChoice: "none" }));
  assert.deepEqual(fork.messages.map(m => (m as Msg).role), claudePrompt(req(messages, base)).messages.map(m => (m as Msg).role));
  assert.deepEqual(violations(fork.system, fork.messages, { allowTrailingSystem: true }), []);
});
