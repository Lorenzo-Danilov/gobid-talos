import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSessionUsage, saveSessionUsage, trackSessionUsage, type SessionUsageRecord } from "../src/core/session-usage.js";
import { SessionUsageState } from "../src/tui/session-usage.js";
import { CostTracker } from "../src/tui/cost-tracker.js";
import { buildUsageFooter, subscriptionDetails, composerUsageHint } from "../src/tui/usage-footer.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import type { AgentEvent, Provider } from "../src/core/types.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { withRetry } from "../src/providers/retry.js";
import { setLanguage } from "../src/tui/i18n.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const tracker = () => new CostTracker(() => ({ inputCost: 1, outputCost: 1, totalCost: 2, known: true }));
const record = (overrides: Partial<SessionUsageRecord> = {}): SessionUsageRecord => ({ id: "call-1", sessionId: "chat-a",
  model: "chatgpt/gpt-test", providerId: "chatgpt", at: 1000,
  usage: { inputTokens: 100, outputTokens: 25, cacheReadTokens: 40, cacheWriteTokens: 10 }, ...overrides });

test("usage: resume, nuova chat e collaboratori conservano totali separati e senza duplicati", () => {
  const directory = mkdtempSync(join(tmpdir(), "talos-usage-"));
  saveSessionUsage(directory, "chat-a", record());
  const state = new SessionUsageState(tracker());
  state.restore(directory, "chat-a");
  assert.equal(state.cost.snapshot().totalProviderTokens, 175);
  assert.equal(state.cost.snapshot().anyPriced, false, "un abbonamento non e' fatturazione API");
  const child = record({ id: "child-1", sessionId: "child", actor: "ui", model: "openai/model-b", providerId: "openai",
    usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.1 } });
  state.observe({ type: "usage", record: child, persisted: true });
  state.observe({ type: "usage", record: child, persisted: true });
  assert.equal(state.cost.snapshot().totalProviderTokens, 190);
  assert.equal(state.cost.snapshot().totalCost, 0.1);
  state.restore(directory, "new-chat");
  assert.equal(state.cost.snapshot().totalProviderTokens, 0);
  state.restore(directory, "chat-a");
  assert.equal(state.cost.snapshot().totalProviderTokens, 190);
  assert.equal(state.cost.snapshot().totalTurns, 2);
  assert.equal(state.cost.snapshot().perModel.length, 2);
});

test("usage: storico parziale e dati illeggibili non diventano uno zero completo", () => {
  const directory = mkdtempSync(join(tmpdir(), "talos-usage-partial-"));
  const state = new SessionUsageState(tracker());
  state.restore(directory, "legacy-chat", 500);
  assert.equal(state.incomplete, true);
  saveSessionUsage(directory, "chat-a", record());
  appendFileSync(join(directory, "chat-a.jsonl"), '{"type":"usage","data":{"incompleto":\n');
  const saved = readSessionUsage(directory, "chat-a");
  assert.equal(saved.records.length, 1);
  assert.equal(saved.incomplete, true);
  state.restore(directory, "chat-a", 100);
  assert.equal(state.incomplete, true);
  state.observe({ type: "usage", record: record({ id: "missing", usage: undefined }), persisted: false });
  assert.equal(state.missing, 1);
  assert.equal(state.unsaved, true);
  assert.equal(saveSessionUsage(directory, "../escape", record()), false);
});

test("usage: decorazione annidata conta una sola volta e registra solo metadati", async () => {
  const directory = mkdtempSync(join(tmpdir(), "talos-usage-provider-"));
  const events: AgentEvent[] = [];
  const raw: Provider = { id: "test", models: ["model"], complete: async () => ({ text: "RISPOSTA_PRIVATA", toolCalls: [], stopReason: "end", usage: record().usage }) };
  const wrapped = trackSessionUsage(raw, directory, "chat-a", e => events.push(e));
  const twice = trackSessionUsage(wrapped, directory, "chat-a", e => events.push(e));
  await twice.complete({ model: "model", system: "SEGRETO", messages: [], tools: [], maxTokens: 100, signal: new AbortController().signal });
  assert.equal(events.filter(e => e.type === "usage").length, 1);
  const saved = readSessionUsage(directory, "chat-a");
  assert.equal(saved.records.length, 1);
  assert.equal(saved.records[0]?.model, "test/model");
  assert.doesNotMatch(readFileSync(join(directory, "chat-a.jsonl"), "utf8"), /SEGRETO|RISPOSTA_PRIVATA/);
});

test("runtime: i token arrivano alla UI e sopravvivono alla ripresa senza dipendere dai timing", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-usage-runtime-"));
  const config = buildConfig({ cwd, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } });
  const session = Session.create(config.sessionDir, "chat-a");
  const state = new SessionUsageState(tracker());
  state.restore(config.sessionDir, session.id);
  const provider: Provider = { id: "chatgpt", models: ["gpt-test"], complete: async () => ({ text: "Ciao", toolCalls: [], stopReason: "end", usage: record().usage }) };
  const events: AgentEvent[] = [];
  await runTurn({ config, session, provider, tools: createToolRegistry({}), env: { TALOS_TIMING: "0" }, confirm: async () => true },
    "ciao", event => { events.push(event); if (event.type === "usage") state.observe(event); }, new AbortController().signal);
  assert.equal(events.filter(e => e.type === "usage").length, 1);
  assert.equal(state.cost.snapshot().totalProviderTokens, 175);
  const reopened = Session.load(config.sessionDir, session.id);
  state.restore(config.sessionDir, reopened.id, reopened.tree().find(n => n.message.role === "assistant")?.ts);
  assert.equal(state.cost.snapshot().totalProviderTokens, 175);
  assert.equal(state.incomplete, false);
});

test("footer: barra stimata e quota settimanale compatte senza cumulati", () => {
  const state = new SessionUsageState(tracker());
  const now = 1000000;
  state.cost.record("chatgpt/model", { inputTokens: 895415, outputTokens: 7368 }, true);
  state.limits.set("chatgpt", { providerId: "chatgpt", capturedAt: now, windows: [
    { id: "primary", label: "Settimanale", utilization: 0.88, resetAt: now + 183600000 },
    { id: "secondary", label: "Secondaria", utilization: 0 },
  ] });
  for (const width of [24, 32, 48, 80, 120]) {
    const rows = buildUsageFooter({ model: "chatgpt/model", cwd: "/test", width, contextTokens: 25000, contextWindow: 100000 }, theme, state, "chatgpt", { order: [] }, now);
    const text = plainText(rows.join("\n"));
    assert.match(text, /(?:att|attivo) 25k/);
    assert.match(text, /7g 12%/);
    assert.doesNotMatch(text, /902|895|Secondaria|Quota 2|100%/);
    assert.equal(rows.length, 2);
    if (width >= 80) {
      assert.equal(rows.length, 2);
      assert.match(plainText(rows[1]!), /model.*7g 12%.*reset 2g 3h/);
      assert.match(plainText(rows[0]!), /(?:Contesto|Ctx)~.*attivo 25k/);
      assert.ok(terminalWidth(rows[0]!) < width);
    }
    for (const row of rows) assert.ok(terminalWidth(row) < width);
  }
  const details = subscriptionDetails("chatgpt", state.limits.get("chatgpt"), theme, now).join(" ");
  assert.match(details, /durata ignota/);
  assert.match(details, /100%/);
});

test("footer: runtime unificato e colori semantici del contesto", () => {
  const state = new SessionUsageState(tracker());
  const painted = new Proxy({}, { get: (_, key) => (s: string) => {
    const colors: Record<string, number> = { accent: 36, red: 31, yellow: 33, green: 32, bold: 1 };
    return `\x1b[${colors[String(key)] ?? 2}m${s}\x1b[0m`;
  } }) as TuiTheme;
  for (const [tokens, color] of [[25, 36], [75, 33], [95, 31]]) {
    const rows = buildUsageFooter({ model: "chatgpt/gpt-test", effort: "high", cwd: "/test", width: 100,
      contextTokens: tokens, contextWindow: 100 }, painted, state, "chatgpt");
    assert.match(plainText(rows[1]!), /gpt-test · high/);
    assert.match(plainText(rows[1]!), /gpt-test.*7g n\/d/);
    assert.ok(rows[0]!.includes(`\x1b[${color}mattivo ${tokens}`));
    assert.ok(terminalWidth(rows[0]!) < 100);
    const input = new BottomInput({ promptText: () => ">", footerLines: () => rows.slice(0, 1),
      belowInputLines: () => rows.slice(1), completion: () => null, hint: () => "",
      onSubmit: async () => {}, onQuit: () => {} });
    const probe = input as unknown as { cols(): number; layout(): { lines: string[]; inputStart: number; inputRows: number } };
    probe.cols = () => 100;
    const view = probe.layout();
    assert.match(plainText(view.lines[view.inputStart - 1]!), /Contesto~/);
    assert.match(plainText(view.lines[view.inputStart + view.inputRows]!), /gpt-test · high/);
    assert.equal(plainText(view.lines.join("\n")).split("gpt-test").length - 1, 1);
    for (const row of rows) assert.ok(terminalWidth(row) < 100);
  }
});

test("footer: dati ignoti, contesto oltre limite e reset scaduto", () => {
  const state = new SessionUsageState(tracker());
  const data = { model: "chatgpt/model", cwd: "/test", width: 120 };
  assert.match(plainText(buildUsageFooter(data, theme, state, "chatgpt").join(" ")), /n\/d/);
  state.limits.set("chatgpt", { providerId: "chatgpt", capturedAt: 0, windows: [
    { id: "secondary", label: "Settimanale", utilization: 1, resetAt: 1000 },
  ] });
  const text = plainText(buildUsageFooter({ ...data, contextTokens: 120, contextWindow: 100 }, theme, state, "chatgpt", { order: [] }, 1000000).join(" "));
  assert.match(text, /attivo 120.*modello 100/);
  assert.match(text, /~0% rim/);
  assert.match(text, /reset atteso/);
  assert.match(text, /120%/);
  assert.doesNotMatch(text, /#{8}/);
  assert.doesNotMatch(text, /Token nuovi/);
});

test("footer: sessione 5h e settimana con reset distinti anche per ChatGPT", () => {
  const now = Date.now();
  for (const providerId of ["claude-code", "chatgpt"]) {
    const state = new SessionUsageState(tracker());
    state.limits.set(providerId, { providerId, capturedAt: now, windows: [
      { id: providerId === "chatgpt" ? "primary" : "5h", label: "Limite 5 ore", utilization: 0.8, resetAt: now + 7200000 },
      { id: providerId === "chatgpt" ? "secondary" : "7d", label: "Settimanale", utilization: 0.4, resetAt: now + 172800000 },
    ] });
    const data = { model: `${providerId}/claude-opus-4-6`, cwd: "/test", width: 120 };
    const text = plainText(buildUsageFooter(data, theme, state, providerId, { order: [] }, now).join("\n"));
    assert.match(text, /5h 20% rim\..*reset 2h 0m.*7g 60% rim\..*reset 2g 0h/);
    for (const width of [24, 32, 48, 80]) {
      const rows = buildUsageFooter({ ...data, width }, theme, state, providerId, { order: [] }, now);
      assert.equal(rows.length, 2);
      assert.match(plainText(rows[1]!), /5h 20%/);
      for (const row of rows) assert.ok(terminalWidth(row) < width);
    }
    setLanguage("en");
    try {
      assert.match(plainText(buildUsageFooter(data, theme, state, providerId, { order: [] }, now).join(" ")), /5h 20% left.*7d 60% left/);
    } finally { setLanguage("it"); }
  }
});

test("runtime: limite della sessione segnalato come errore e quota salvata per /usage", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-quota-runtime-"));
  const config = buildConfig({ cwd, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } });
  const session = Session.create(config.sessionDir, "quota-chat");
  const state = new SessionUsageState(tracker());
  state.restore(config.sessionDir, session.id);
  const raw: Provider = { id: "claude-code", models: ["m"], complete: async () => ({
    text: "You've hit your session limit · resets in 2h", toolCalls: [], stopReason: "error",
  }) };
  const provider = withRetry(raw, { autoResumeSession: false, maxRetries: 0, baseDelayMs: 0, timeoutMs: 0 });
  const events: AgentEvent[] = [];
  await runTurn({ config, session, provider, tools: createToolRegistry({}), confirm: async () => true }, "ciao", event => {
    events.push(event);
    if (event.type === "usage") state.observe(event);
  }, new AbortController().signal);
  const error = events.find(e => e.type === "error");
  assert.ok(error && error.type === "error");
  assert.match(error.message, /Limite raggiunto.*Reset:/);
  assert.equal(error.providerId, "claude-code");
  assert.equal(error.resetAt, state.limits.get("claude-code")?.windows[0]?.resetAt);
  assert.ok(events.some(e => e.type === "turn_end" && e.stopReason === "error" && e.limits?.windows[0]?.id === "5h"));
  assert.equal(session.tree().some(n => n.message.role === "assistant"), false);
  state.restore(config.sessionDir, session.id);
  const details = subscriptionDetails("claude-code", state.limits.get("claude-code"), theme).join(" ");
  assert.match(details, /5h 0% disponibile · limite raggiunto/);
  assert.match(details, /reset 2h 0m/);
});


test("idle cache timing observes only the latest main-session request", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-idle-usage-"));
  const state = new SessionUsageState(tracker());
  state.restore(cwd, "chat-a");
  state.observe({ type: "usage", record: record({ id: "main", at: 100, requestStartedAt: 10 }), persisted: true });
  state.observe({ type: "usage", record: record({ id: "child", sessionId: "worker", at: 200 }), persisted: true });
  state.observe({ type: "usage", record: record({ id: "older", at: 50 }), persisted: true });
  assert.equal(state.lastMainUsage?.id, "main");
  assert.equal(state.lastMainUsage?.requestStartedAt, 10);
  state.restore(cwd, "other");
  assert.equal(state.lastMainUsage, undefined);
});

test("footer: composer distinguishes five-hour and weekly quotas with muted pink and green", () => {
  const state = new SessionUsageState(tracker());
  state.limits.set("chatgpt", { providerId: "chatgpt", capturedAt: 1000, windows: [
    { id: "5h", label: "5h", utilization: .07 }, { id: "7d", label: "7d", utilization: .38 },
  ] });
  const hint = composerUsageHint(state, "chatgpt", theme, 1000, 120);
  assert.match(hint, /\x1b\[38;2;166;126;147m5h 93%/);
  assert.match(hint, /\x1b\[38;2;128;155;133m7d 62%/);
});

test("cache hit display follows the current model and includes cache writes in its denominator",()=>{
 const cwd=mkdtempSync(join(tmpdir(),"talos-model-cache-")),state=new SessionUsageState(tracker());state.restore(cwd,"chat-a");
 const observe=(data:Partial<SessionUsageRecord>)=>state.observe({type:"usage",record:record(data),persisted:true});
 observe({id:"opus",providerId:"claude-code",model:"claude-code/claude-opus-5-5",at:100,usage:{inputTokens:10,outputTokens:20,cacheReadTokens:90,cacheWriteTokens:0}});
 assert.equal(state.cacheHitRate("claude-code","claude-opus-5-5"),0.9);
 assert.equal(state.cacheHitRate("claude-code","claude-fable-5-2"),undefined);
 observe({id:"fable-cold",providerId:"claude-code",model:"claude-code/claude-fable-5-2",at:200,usage:{inputTokens:10,outputTokens:20,cacheReadTokens:0,cacheWriteTokens:90}});
 assert.equal(state.cacheHitRate("claude-code","claude-fable-5-2"),0);
 assert.equal(state.cacheHitRate("claude-code","claude-opus-5-5"),undefined);
 observe({id:"fable-warm",providerId:"claude-code",model:"claude-code/claude-fable-5-2",at:300,usage:{inputTokens:10,outputTokens:20,cacheReadTokens:80,cacheWriteTokens:10}});
 assert.equal(state.cacheHitRate("claude-code","claude-code/claude-fable-5-2"),0.8);
 observe({id:"worker",sessionId:"worker",at:400});observe({id:"helper",purpose:"auxiliary",at:500});
 assert.equal(state.cacheHitRate("claude-code","claude-fable-5-2"),0.8);
 observe({id:"older",providerId:"claude-code",model:"claude-code/claude-opus-5-5",at:50});
 assert.equal(state.cacheHitRate("claude-code","claude-fable-5-2"),0.8);
 state.restore(cwd,"other");assert.equal(state.cacheHitRate("claude-code","claude-fable-5-2"),undefined);
});
