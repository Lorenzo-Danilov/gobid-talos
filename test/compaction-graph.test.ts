import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compactNow, runTurn } from "../src/core/agent.js";
import { estimateMessagesTokens, planCompactionMove } from "../src/core/compaction.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { ExtensionHost } from "../src/extensions/loader.js";
import type { CompleteInput, ModelTurn, Provider } from "../src/core/types.js";
import { estimateTokens } from "../src/core/token-estimate.js";

const SUMMARIZER = /compressore di contesto Danilov/;

function isSummarizerCall(input: CompleteInput): boolean {
  return SUMMARIZER.test(input.system ?? "");
}

function userTextOf(input: CompleteInput): string {
  return input.messages
    .flatMap((m) => m.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text))
    .join("\n");
}

function harnessProvider(summarize: (input: CompleteInput, call: number) => Promise<string>) {
  const calls: CompleteInput[] = [];
  let summaries = 0;
  const provider: Provider = {
    id: "fake",
    models: [],
    async complete(input: CompleteInput): Promise<ModelTurn> {
      calls.push(input);
      if (isSummarizerCall(input)) {
        summaries += 1;
        return { text: await summarize(input, summaries), toolCalls: [], stopReason: "end" };
      }
      return { text: "fatto", toolCalls: [], stopReason: "end" };
    },
  };
  return { provider, calls, summarizerCalls: () => calls.filter(isSummarizerCall) };
}

function harness(env: NodeJS.ProcessEnv, id: string, provider: Provider) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-cgraph-"));
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, id);
  return {
    config,
    session,
    deps: { provider, tools: new ToolRegistry(), session, config, env, confirm: async () => true },
  };
}

function historyText(session: Session): string {
  return session
    .history()
    .flatMap((m) => m.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text))
    .join("\n");
}

test("mossa del compattatore: quattro archi, decisi solo dai numeri", () => {
  const base = { enabled: true, contextWindow: 1_000, reserveTokens: 100, inFlight: false };
  assert.equal(planCompactionMove({ ...base, tokens: 500 }), "none");
  assert.equal(planCompactionMove({ ...base, tokens: 800 }), "speculative");
  assert.equal(planCompactionMove({ ...base, tokens: 950 }), "now");
  assert.equal(planCompactionMove({ ...base, tokens: 800, inFlight: true }), "none");
  assert.equal(planCompactionMove({ ...base, tokens: 950, inFlight: true }), "await");
  assert.equal(planCompactionMove({ ...base, enabled: false, tokens: 5_000 }), "none");
});

test("compattazione: la soglia include il system costruito a runtime", async () => {
  const { provider, calls } = harnessProvider(async () => "Stato precedente verificato.");
  const { deps, config, session } = harness({
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never",
  }, "runtime-system", provider);
  const host = new ExtensionHost(deps.tools, config.cwd);
  host.publicApi().on("before_agent_start", () => ({ systemAppend: "regola ".repeat(300) }));
  session.append({ role: "user", content: [{ type: "text", text: "a".repeat(900) }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "b".repeat(900) }] });
  await runTurn({
    ...deps, host,
    config: {
      ...config, system: "Base", contextWindow: 1_000,
      compaction: { ...config.compaction, keepRecentTokens: 1, reserveTokens: 100, perRoom: false },
    },
  }, "continua", () => {}, new AbortController().signal);
  assert.ok(isSummarizerCall(calls[0]!), "il system aggiuntivo deve far compattare prima della risposta");
  assert.ok(session.lastCompaction);
});

test("compattazione: se il riassunto perde un'ancora, un tentativo di riparazione mirata", async () => {
  const { provider, summarizerCalls } = harnessProvider(async (_input, call) =>
    call === 1
      ? "INDICE\n1 = lavoro\nOUTPUT: ho sistemato qualcosa"
      : "INDICE\n1 = lavoro\n@goal[T7]: rifattorizzare parseConfig\nOUTPUT: T7 in corso",
  );
  const { deps, session } = harness({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_KEEP_RECENT_TOKENS: "1" }, "repair", provider);

  session.append({ role: "user", content: [{ type: "text", text: "T7: rifattorizza parseConfig" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "fatto il primo pezzo\nARCHIVED-LOG-".repeat(5_000) }] });
  session.append({ role: "user", content: [{ type: "text", text: "continua" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "avanti cosi'" }] });

  const done = await compactNow(deps, new AbortController().signal, () => {}, undefined, ["T7"]);
  assert.equal(done, true);

  const calls = summarizerCalls();
  assert.equal(calls.length, 2, "una compressione + una riparazione");
  assert.match(userTextOf(calls[1] as CompleteInput), /PERSO/, "la riparazione dichiara cosa manca");
  assert.match(userTextOf(calls[1] as CompleteInput), /T7/);
  assert.match(userTextOf(calls[0] as CompleteInput), /ARCHIVED-LOG-/);
  assert.doesNotMatch(userTextOf(calls[1] as CompleteInput), /ARCHIVED-LOG-/);
  assert.match(userTextOf(calls[1] as CompleteInput), /ho sistemato qualcosa/);
  assert.match(userTextOf(calls[1] as CompleteInput), /T7: rifattorizza parseConfig/);
  assert.ok(userTextOf(calls[1] as CompleteInput).length < userTextOf(calls[0] as CompleteInput).length / 10,
    "repair uses the summary and bounded evidence, not the full transcript");

  const history = historyText(session);
  assert.match(history, /T7/, "l'ancora e' tornata nel riassunto");
  assert.doesNotMatch(history, /ANCORE PRESERVATE/, "riparato dal modello: nessun innesto necessario");
});

test("compattazione: se anche la riparazione perde l'ancora, la si innesta verbatim", async () => {
  const { provider, summarizerCalls } = harnessProvider(async () => "INDICE\n1 = lavoro\nOUTPUT: cose fatte");
  const { deps, session } = harness({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_KEEP_RECENT_TOKENS: "1" }, "graft", provider);

  session.append({ role: "user", content: [{ type: "text", text: "T7: rifattorizza parseConfig" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "parseConfig ora accetta un buffer" }] });
  session.append({ role: "user", content: [{ type: "text", text: "continua" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "avanti" }] });

  assert.equal(await compactNow(deps, new AbortController().signal, () => {}, undefined, ["parseConfig"]), true);
  assert.equal(summarizerCalls().length, 2);

  const history = historyText(session);
  assert.match(history, /ANCORE PRESERVATE/, "cio' che il modello non dice lo innestiamo noi");
  assert.match(history, /@ancora\[parseConfig\]/);
  assert.match(history, /accetta un buffer/, "lo stralcio e' verbatim dai messaggi che spariscono");
});

test("compattazione: un'ancora gia' nei messaggi conservati non innesca repair o innesti", async () => {
  const { provider, summarizerCalls } = harnessProvider(async () => "INDICE\n1 = lavoro\nOUTPUT: prefisso compresso");
  const { deps, session } = harness({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_KEEP_RECENT_TOKENS: "1" }, "kept-anchor", provider);

  session.append({ role: "user", content: [{ type: "text", text: "prefisso vecchio" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "risposta vecchia" }] });
  session.append({ role: "user", content: [{ type: "text", text: "continua parseConfig" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "parseConfig resta nel turno live" }] });

  assert.equal(await compactNow(deps, new AbortController().signal, () => {}, undefined, ["parseConfig"]), true);
  assert.equal(summarizerCalls().length, 1, "toKeep conserva gia' l'ancora: nessuna repair");
  assert.doesNotMatch(historyText(session), /ANCORE PRESERVATE/);
});

test("compattazioni successive: riassumono solo la live chain e passano il summary precedente separato", async () => {
  const { provider, summarizerCalls } = harnessProvider(async (_input, call) => `SUMMARY-${call}`);
  const { deps, session } = harness({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_KEEP_RECENT_TOKENS: "1" }, "successive", provider);

  session.append({ role: "user", content: [{ type: "text", text: "SEGRETO-PREFISSO-VECCHIO" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "vecchia risposta" }] });
  session.append({ role: "user", content: [{ type: "text", text: "LIVE-UNO" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "risposta live uno" }] });
  assert.equal(await compactNow(deps, new AbortController().signal, () => {}), true);

  session.append({ role: "user", content: [{ type: "text", text: "LIVE-DUE" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "risposta live due" }] });
  const nodeChain = session.nodeChain.bind(session);
  session.nodeChain = firstId => {
    assert.ok(firstId, "subsequent compaction must stop before the archived prefix");
    return nodeChain(firstId);
  };
  assert.equal(await compactNow(deps, new AbortController().signal, () => {}), true);

  const calls = summarizerCalls();
  assert.equal(calls.length, 2);
  const second = userTextOf(calls[1] as CompleteInput);
  assert.match(second, /Riassunto precedente:\s*SUMMARY-1/);
  assert.match(second, /LIVE-UNO/, "il tratto live appena superato va riassunto");
  assert.doesNotMatch(second, /SEGRETO-PREFISSO-VECCHIO/, "il prefisso gia' compattato non va duplicato");
});

test("compattazioni successive: il fallback delle ancore usa il summary precedente", async () => {
  const { provider, summarizerCalls } = harnessProvider(async (_input, call) =>
    call === 1
      ? "INDICE\n@goal[parseConfig]: parseConfig accetta un buffer verificato\nOUTPUT: lavoro aperto"
      : "INDICE\n1 = avanzamento\nOUTPUT: dettaglio omesso",
  );
  const { deps, session } = harness({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_KEEP_RECENT_TOKENS: "1" }, "successive-anchor-fallback", provider);

  session.append({ role: "user", content: [{ type: "text", text: "prefisso iniziale" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "prima risposta" }] });
  session.append({ role: "user", content: [{ type: "text", text: "continua" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "primo tratto live" }] });
  assert.equal(await compactNow(deps, new AbortController().signal, () => {}, undefined, ["parseConfig"]), true);

  session.append({ role: "user", content: [{ type: "text", text: "continua ancora" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "secondo tratto live" }] });
  assert.equal(await compactNow(deps, new AbortController().signal, () => {}, undefined, ["parseConfig"]), true);

  assert.equal(summarizerCalls().length, 3, "seconda sintesi + repair perdono l'ancora");
  const history = historyText(session);
  assert.match(history, /@ancora\[parseConfig\]: @goal\[parseConfig\]: parseConfig accetta un buffer verificato/);
  assert.doesNotMatch(history, /nessun dettaglio nei messaggi compattati/);
});

test("compattazione: error e max_tokens lasciano cronologia e metadata intatti", async () => {
  for (const stopReason of ["error", "max_tokens"] as const) {
    const provider: Provider = {
      id: `non-terminal-${stopReason}`,
      models: [],
      async complete() {
        return { text: "SUMMARY PARZIALE", toolCalls: [], stopReason };
      },
    };
    const { deps, session } = harness({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_KEEP_RECENT_TOKENS: "1" }, `non-terminal-${stopReason}`, provider);
    session.append({ role: "user", content: [{ type: "text", text: "primo" }] });
    session.append({ role: "assistant", content: [{ type: "text", text: "risposta" }] });
    session.append({ role: "user", content: [{ type: "text", text: "secondo" }] });
    session.append({ role: "assistant", content: [{ type: "text", text: "altra risposta" }] });
    const before = historyText(session);

    assert.equal(await compactNow(deps, new AbortController().signal, () => {}), false);
    assert.equal(session.lastCompaction, null);
    assert.equal(historyText(session), before);
  }
});

test("compattazione: senza ancore il comportamento resta quello di prima", async () => {
  const { provider, summarizerCalls } = harnessProvider(async () => "INDICE\n1 = lavoro\nOUTPUT: cose fatte");
  const { deps, session } = harness({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_KEEP_RECENT_TOKENS: "1" }, "plain", provider);

  session.append({ role: "user", content: [{ type: "text", text: "primo" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "risposta" }] });
  session.append({ role: "user", content: [{ type: "text", text: "secondo" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "altra risposta" }] });

  assert.equal(await compactNow(deps, new AbortController().signal, () => {}), true);
  assert.equal(summarizerCalls().length, 1, "nessuna verifica da fare, nessuna chiamata in piu'");
  assert.doesNotMatch(historyText(session), /ANCORE PRESERVATE/);
});

test("compattazione speculativa: il turno non aspetta il compattatore", async () => {
  let release: (() => void) | null = null;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let summarizerStarted = false;
  const { provider, summarizerCalls, calls } = harnessProvider(async () => {
    summarizerStarted = true;
    await blocked;
    return "INDICE\n1 = lavoro\nOUTPUT: riassunto tardivo";
  });

  const env = {
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_CTX_LEARN: "0",
    TALOS_ROOM_COMPACT: "never",
    TALOS_AUTOCOMPACT_PCT_OVERRIDE: "80",
  } as NodeJS.ProcessEnv;
  const { deps, config, session } = harness(env, "spec", provider);
  await runTurn(deps, `primo task ${"alfa ".repeat(2_000)}`, () => {}, new AbortController().signal);
  assert.equal(session.lastCompaction, null);

  await runTurn(deps, "secondo task", () => {}, new AbortController().signal);
  const firstRequest = calls.findLast((input) => !isSummarizerCall(input))!;
  const tokens = estimateTokens(firstRequest.system) + estimateTokens(firstRequest.turnContext ?? "")
    + estimateMessagesTokens(session.history());
  const reserve = 10;
  const window = Math.ceil(tokens / 0.9 / 0.75);
  const specConfig = buildConfig({
    cwd: config.cwd,
    env: {
      ...env,
      TALOS_CONTEXT_WINDOW: String(window),
      TALOS_RESERVE_TOKENS: String(reserve),
      TALOS_KEEP_RECENT_TOKENS: "1",
    } as NodeJS.ProcessEnv,
  });
  const specDeps = { ...deps, config: { ...specConfig, sessionDir: config.sessionDir } };

  const timeout = setTimeout(() => release?.(), 5_000);
  try {
    await runTurn(specDeps, "secondo task", () => {}, new AbortController().signal);
    assert.equal(summarizerStarted, true, "la compattazione e' partita");
    assert.equal(session.lastCompaction, null, "ma il turno non l'ha attesa");
  } finally {
    clearTimeout(timeout);
    release?.();
  }

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(summarizerCalls().length, 1, "una sola compattazione, non una per turno");
  assert.ok(session.lastCompaction, "quando finisce, il contesto e' compattato");
});

for (const outcome of ["success", "empty", "error", "abort"] as const) {
  test(`compaction lifecycle closes on ${outcome} and preserves history unless applied`, async () => {
    const controller = new AbortController();
    const events: string[] = [];
    const { provider } = harnessProvider(async () => {
      assert.equal(events[0], "compacting");
      if (outcome === "abort") controller.abort();
      if (outcome === "error") throw new Error("summary failed");
      return outcome === "empty" ? "" : "A valid summary of the previous work.";
    });
    const { deps, session, config } = harness({ TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0" }, `lifecycle-${outcome}`, provider);
    session.append({ role: "user", content: [{ type: "text", text: "previous work ".repeat(1000) }] });
    session.append({ role: "assistant", content: [{ type: "text", text: "recent answer" }] });
    const before = session.history();
    try {
      await compactNow({ ...deps, config: { ...config, compaction: { ...config.compaction, keepRecentTokens: 1 } } },
        controller.signal, event => events.push(event.type));
    } catch (error) { assert.equal(outcome, "error"); }
    assert.equal(events[0], "compacting");
    assert.equal(events.at(-1), "compaction_end");
    assert.equal(events.filter(type => type === "compaction_end").length, 1);
    if (outcome === "success") assert.ok(events.includes("compacted"));
    else { assert.ok(!events.includes("compacted")); assert.deepEqual(session.history(), before); }
  });
}
