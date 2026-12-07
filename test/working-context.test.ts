import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { compactNow, projectedContextTokens, runTurn, type AgentDeps } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { contextPolicy, workingContextLimits } from "../src/core/context-policy.js";
import { checkpointTasks, completedWaypoints } from "../src/core/compaction-checkpoint.js";
import { estimateMessagesTokens, planCompaction } from "../src/core/compaction.js";
import { buildContextLedger } from "../src/core/context-ledger.js";
import { Session } from "../src/core/session.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import type { CompleteInput, Message, ModelTurn, Provider } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { ContextMeter } from "../src/tui/context-meter.js";
import { GobidGroupRuntime } from "../src/gobidgroup/runtime.js";

const end = (text = "Fatto"): ModelTurn => ({ text, toolCalls: [], stopReason: "end" });
const text = (role: Message["role"], body: string): Message => ({ role, content: [{ type: "text", text: body }] });
const summaryCall = (input: CompleteInput): boolean => input.system.includes("compressore di contesto");
const transcript = (messages: readonly Message[]): string => JSON.stringify(messages);

function fixture(t: TestContext, complete: Provider["complete"], overrides: NodeJS.ProcessEnv = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-working-context-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_CONTEXT_LIVE: "0",
    TALOS_MAX_COMPLETION_REPAIRS: "0", TALOS_CONTEXT_WINDOW: "1050000", TALOS_LARGE_WINDOW_AUTOCOMPACT: "0", ...overrides };
  const config = { ...buildConfig({ cwd, env, model: "fake/m" }), system: "Assistente di test." };
  const session = Session.create(config.sessionDir, "working");
  const deps: AgentDeps = { config, session, env, tools: new ToolRegistry(),
    provider: { id: "fake", models: ["m"], complete }, confirm: async () => true };
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return { deps, session, store: () => GobidGroupPlanStore.open(config.sessionDir, session.id) };
}

function history(session: Session, tokens: number): void {
  session.append(text("user", "Sistema src/parser.ts; conserva il formato pubblico."));
  for (let i = 0; i < tokens / 5_000; i++) session.append(text("assistant", `blocco ${i}: ${"x".repeat(20_000)}`));
}

test("working budget follows provider capacity with output reserve and explicit lower caps", () => {
  const defaults = contextPolicy({ TALOS_LARGE_WINDOW_AUTOCOMPACT: "0" });
  assert.deepEqual(workingContextLimits(defaults, 1_050_000, 16_384, 128_000), { active: 922_000, checkpoint: 829_800 });
  assert.deepEqual(workingContextLimits(contextPolicy({}), 1_050_000, 16_384, 128_000), { active: 922_000, checkpoint: 400_000, target: 400_000 });
  assert.deepEqual(workingContextLimits(defaults, 32_000, 8_000), { active: 24_000, checkpoint: 21_600 });
  assert.deepEqual(workingContextLimits(defaults, 1_050_000, 16_384, 4096, 922_000), { active: 922_000, checkpoint: 829_800 });
  assert.equal(workingContextLimits(contextPolicy({ TALOS_WORKING_CONTEXT_TOKENS: "256000" }), 1_050_000, 16_384).active, 256_000);
  for (const raw of ["0", "-1", "NaN", "3.4", ""]) assert.equal(contextPolicy({ TALOS_WORKING_CONTEXT_TOKENS: raw }).workingContextTokens, 0);
  const ledger = buildContextLedger({ model: "fake", contextWindow: 1_050_000, reserveTokens: 16_384,
    workingContextTokens: 128_000, system: "test", messages: [text("user", "x".repeat(256_000))] });
  assert.equal(ledger.compactAt, 128_000);
  assert.equal(ledger.window, 1_050_000);
  assert.ok(ledger.pressure >= 0.5 && ledger.fraction < 0.07);
});

test("a long tool turn after an earlier conversation can compact inside the turn without splitting tool pairs", () => {
  const messages: Message[] = [text("user", "vecchio"), text("assistant", "ok"), text("user", "richiesta attuale")];
  for (let i = 0; i < 10; i++) {
    messages.push({ role: "assistant", content: [{ type: "tool_call", name: "read_file", id: String(i), input: {} }] });
    messages.push({ role: "tool", content: [{ type: "tool_result", callId: String(i), output: "x".repeat(20_000), isError: false }] });
  }
  const plan = planCompaction(messages, 10_000)!;
  assert.ok(plan.cutIndex > 3, "the old user boundary must not retain the entire 50k turn");
  assert.ok(estimateMessagesTokens(plan.toKeep) < 11_000);
  const calls = new Set(plan.toKeep.flatMap(message => message.content.filter(part => part.type === "tool_call").map(part => part.id)));
  for (const message of plan.toKeep) for (const part of message.content) {
    if (part.type === "tool_result") assert.ok(calls.has(part.callId));
  }
});

test("an explicit 128k cap compacts 150k before the next request", async t => {
  let calls = 0;
  let summaries = 0;
  const h = fixture(t, async input => {
    if (summaryCall(input)) { summaries++; return end("Parser: formato pubblico invariato; verificare src/parser.ts."); }
    calls++;
    assert.ok(estimateMessagesTokens(input.messages) < 35_000);
    assert.match(transcript(input.messages), /continua il parser/);
    return end();
  }, { TALOS_ROOM_COMPACT: "never", TALOS_WORKING_CONTEXT_TOKENS: "128000" });
  history(h.session, 150_000);
  await runTurn(h.deps, "continua il parser", () => {}, new AbortController().signal);
  assert.equal(calls, 1);
  assert.ok(summaries >= 1 && summaries <= 2);
  assert.ok(h.session.lastCompaction);
  assert.ok(estimateMessagesTokens(h.session.nodeChain().map(node => node.message)) > 150_000, "original history remains on disk");
});

test("default provider window keeps 150k history through resume and response completion without summary calls", async t => {
  let calls = 0;
  const h = fixture(t, async input => {
    assert.equal(summaryCall(input), false);
    assert.ok(estimateMessagesTokens(input.messages) >= 150_000);
    calls++;
    return end();
  });
  history(h.session, 150_000);
  await runTurn(h.deps, "continua il parser", () => {}, new AbortController().signal);
  assert.equal(calls, 1);
  assert.equal(h.session.lastCompaction, null);
  const meter = new ContextMeter().read({ ...h.deps, env: h.deps.env! });
  assert.ok(meter.workingTarget! > 900_000);
});

for (const explicit of [false, true]) test(`completed ${explicit ? "@compact" : "ordinary"} waypoint compacts at a safe tool boundary`, async t => {
  let turns = 0;
  let summarized = false;
  const h = fixture(t, async input => {
    if (summaryCall(input)) {
      summarized = true;
      assert.match(transcript(input.messages), /src\/parser.ts/);
      return end("Parser aggiornato e verificato.");
    }
    if (turns++ === 0) {
      assert.equal(summarized, false, "do not compact a pending task at a checkpoint");
      return { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "mark", name: "gobidgroup_mark",
        input: { group: "master", task: "T01", status: "completed", evidence: "bun test test/parser.test.ts: 8 test passed" } }] };
    }
    assert.equal(summarized, true);
    assert.match(transcript(input.messages), /"callId":"mark"/);
    assert.match(transcript(input.messages), /"id":"mark"/);
    assert.match(h.session.lastCompaction!.summary, /master\/T02/);
    assert.match(h.session.lastCompaction!.summary, /Verifica src\/parser.ts senza cambiare API/);
    assert.ok(estimateMessagesTokens(input.messages) < 35_000);
    return end();
  }, { TALOS_WORKING_CONTEXT_TOKENS: "128000", TALOS_COMPACT_AT: "0.5" });
  h.store().setCastle("master", "Parser", [`Aggiorna parser ${explicit ? "@compact" : ""}`, "Verifica src/parser.ts senza cambiare API"]);
  history(h.session, explicit ? 35_000 : 70_000);
  const tools = createToolRegistry({ TALOS_TOOL_PROFILE: "standard" }).scoped({ allow: ["gobidgroup_mark"] });
  await runTurn({ ...h.deps, tools }, "prosegui", () => {}, new AbortController().signal);
  assert.equal(turns, 2);
  assert.equal(h.store().castle("master")!.tasks[0]!.status, "completed");
  const reopened = Session.load(h.deps.config.sessionDir, h.session.id);
  assert.equal(reopened.lastCompaction!.summary, h.session.lastCompaction!.summary);
  const reading = new ContextMeter().read({ ...h.deps, session: reopened, env: h.deps.env! });
  assert.ok(reading.archived.reduce((sum, block) => sum + block.tokens, 0) > 10_000);
});

test("waypoints require an actual completion with evidence; deletion, failure, and historical completion do not trigger", t => {
  const h = fixture(t, async () => end());
  h.store().setCastle("master", "Piano", ["Primo @compact", "Secondo"]);
  const before = checkpointTasks(h.deps.config, h.session.id)!;
  h.store().mark("master", "T01", "completed");
  assert.equal(completedWaypoints(before, checkpointTasks(h.deps.config, h.session.id)!).length, 0);
  h.store().mark("master", "T01", "completed", "test parser: 8 passed");
  const after = checkpointTasks(h.deps.config, h.session.id)!;
  assert.equal(completedWaypoints(before, after).length, 1);
  assert.equal(completedWaypoints(after, after).length, 0);
  assert.equal(completedWaypoints(before, []).length, 0);
  h.store().mark("master", "T01", "failed");
  assert.equal(completedWaypoints(before, checkpointTasks(h.deps.config, h.session.id)!).length, 0);
  const scoped = checkpointTasks({ ...h.deps.config, planCastle: "master", planTasks: ["T02"] }, h.session.id)!;
  assert.deepEqual(scoped.map(task => task.ref), ["master/T02"]);
});

test("a completed waypoint becomes eligible when concrete evidence arrives later", t => {
  const h = fixture(t, async () => end());
  h.store().setCastle("master", "Piano", ["Verifica parser @compact"]);
  h.store().mark("master", "T01", "completed");
  const withoutEvidence = checkpointTasks(h.deps.config, h.session.id)!;
  h.store().addEvidence("master", "T01", "bun test test/parser.test.ts: 8 passed");
  const verified = checkpointTasks(h.deps.config, h.session.id)!;
  assert.equal(completedWaypoints(withoutEvidence, verified).length, 1);
  assert.equal(completedWaypoints(verified, verified).length, 0);
});

for (const requested of [0, 4096, 16000]) test(`summarizer output is bounded when maxTokens=${requested}`, async t => {
  let summaries = 0;
  const h = fixture(t, async input => {
    summaries++;
    assert.equal(input.maxTokens, requested === 4096 ? 4096 : 8192);
    return end("Riassunto completo del parser.");
  });
  history(h.session, 45000);
  const config = { ...h.deps.config, maxTokens: requested };
  assert.equal(await compactNow({ ...h.deps, config }, new AbortController().signal, () => {}), true);
  assert.equal(summaries, 1);
});

test("manual compact preserves the request cut from a long turn and authoritative open tasks even if the model omits them", async t => {
  const h = fixture(t, async input => {
    assert.match(transcript(input.messages), /mantieni i vincoli/);
    return end("Riepilogo minimale.");
  });
  history(h.session, 45_000);
  h.store().setCastle("master", "Parser", ["Verifica src/parser.ts", "Aggiorna documentazione"]);
  h.store().mark("master", "T01", "running");
  const before = projectedContextTokens(h.deps);
  assert.equal(await compactNow(h.deps, new AbortController().signal, () => {}, "mantieni i vincoli"), true);
  assert.ok(projectedContextTokens(h.deps) < before / 2);
  const summary = h.session.lastCompaction!.summary;
  assert.match(summary, /conserva il formato pubblico/);
  assert.match(summary, /master\/T01/);
  assert.match(summary, /running/);
  assert.match(summary, /Aggiorna documentazione/);
});

test("explicit end-of-response checkpoints retain the full conversation archive", async t => {
  const h = fixture(t, async input => end(summaryCall(input) ? "Parser: richiesta e vincoli preservati." : "Risposta completata"),
    { TALOS_WORKING_CONTEXT_TOKENS: "128000", TALOS_COMPACT_AT: "0.5" });
  history(h.session, 70_000);
  await runTurn(h.deps, "spiegami lo stato", () => {}, new AbortController().signal);
  assert.ok(h.session.lastCompaction);
  assert.ok(projectedContextTokens(h.deps) < 30_000);
  assert.match(transcript(h.session.history()), /Risposta completata/);
  assert.ok(estimateMessagesTokens(h.session.nodeChain().map(node => node.message)) > 70_000);
});

for (const mode of ["disabled", "never", "perRoom"] as const) test(`automatic waypoint opt-out: ${mode}`, async t => {
  let turns = 0;
  const h = fixture(t, async input => {
    assert.equal(summaryCall(input), false);
    if (turns++ === 0) return { text: "", stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: "done", name: "gobidgroup_mark",
      input: { task: "T01", status: "completed", evidence: "bun test parser: 8 passed" } }] };
    return end();
  }, mode === "disabled" ? { TALOS_COMPACTION: "0" } : mode === "never" ? { TALOS_ROOM_COMPACT: "never" } : {});
  h.store().setCastle("master", "Parser", ["Verifica src/parser.ts @compact"]);
  history(h.session, 35_000);
  const config = mode === "perRoom" ? { ...h.deps.config, compaction: { ...h.deps.config.compaction, perRoom: false } } : h.deps.config;
  const tools = createToolRegistry({ TALOS_TOOL_PROFILE: "standard" }).scoped({ allow: ["gobidgroup_mark"] });
  await runTurn({ ...h.deps, config, tools }, "prosegui", () => {}, new AbortController().signal);
  assert.equal(h.session.lastCompaction, null);
});

test("manual compact updates the JSON session summary while all plan groups remain in their store", async t => {
  let summary = 0;
  const h = fixture(t, async input => {
    summary++;
    if (summary > 1) assert.match(transcript(input.messages), /evidenzia i test/);
    return end(summary === 1 ? "Prima sintesi." : "Test parser da eseguire; contratto pubblico invariato.");
  });
  history(h.session, 45_000);
  h.store().setCastle("api", "API", ["Test src/parser.ts"]);
  h.store().setCastle("docs", "Documentazione", ["Aggiorna README.md"]);
  await compactNow(h.deps, new AbortController().signal, () => {});
  await compactNow(h.deps, new AbortController().signal, () => {}, "evidenzia i test");
  assert.equal(summary, 2);
  const runtime = new GobidGroupRuntime(h.deps.config.cwd);
  runtime.loadPlan(h.deps.config.sessionDir, h.session.id);
  assert.deepEqual(runtime.state().kingdom.castles.map(group => group.slug).sort(), ["api", "docs"]);
  assert.match(transcript(h.session.history()), /Test parser da eseguire; contratto pubblico invariato/);
});

test("the summarizer consumes archived output references while the original stays recoverable", async t => {
  const h = fixture(t, async input => {
    const sent = transcript(input.messages);
    assert.ok(sent.length < 150_000);
    assert.doesNotMatch(sent, /ARCHIVED-SECRET/);
    assert.match(sent, /tr1/);
    return end("Output vecchio recuperabile con output_page: tr1.");
  }, { TALOS_TOOL_INDEX_TRIGGER: "10000", TALOS_TOOL_INDEX_KEEP: "6000", TALOS_TOOL_INDEX_KEEP_RECENT: "1" });
  h.session.append(text("user", "Analizza file"));
  h.session.append({ role: "assistant", content: [{ type: "tool_call", id: "old", name: "read_file", input: {} }] });
  const output = `${"x".repeat(468_000)}ARCHIVED-SECRET`;
  h.session.append({ role: "tool", content: [{ type: "tool_result", callId: "old", output, isError: false }] });
  const store = ToolOutputStore.open(h.deps.config.sessionDir, h.session.id);
  const saved = store.put("old", "read_file", output)!;
  for (let i = 0; i < 9; i++) h.session.append(text("assistant", "y".repeat(20_000)));
  h.session.append({ role: "assistant", content: [{ type: "tool_call", id: "recent", name: "read_file", input: {} }] });
  h.session.append({ role: "tool", content: [{ type: "tool_result", callId: "recent", output: "recente", isError: false }] });
  await compactNow(h.deps, new AbortController().signal, () => {});
  assert.ok(store.text(saved.id) === output, "the original archived output remains byte-identical");
});

for (const change of ["append", "abort", "branch"] as const) test(`in-flight compact handles ${change} without losing session state`, async t => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let summaries = 0;
  const h = fixture(t, async () => { summaries++; await blocked; return end("Riepilogo completo."); });
  history(h.session, 45_000);
  const controller = new AbortController();
  const pending = compactNow(h.deps, controller.signal, () => {});
  const joined = compactNow(h.deps, controller.signal, () => {});
  if (change === "append") h.session.append(text("user", "Nuova richiesta da conservare interamente"));
  if (change === "abort") controller.abort();
  if (change === "branch") h.session.checkout(h.session.nodeChain()[0]!.id);
  const before = transcript(h.session.history());
  release();
  assert.equal(await pending, change === "append");
  assert.equal(await joined, change === "append");
  assert.equal(summaries, 1);
  if (change === "append") assert.match(transcript(h.session.history()), /Nuova richiesta da conservare interamente/);
  else assert.equal(transcript(h.session.history()), before);
});
