import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  claim,
  claimable,
  completeItem,
  counts,
  expire,
  failItem,
  formatQueue,
  heartbeat,
  makeItem,
  WorkQueue,
  type WorkItem,
} from "../src/gobidgroup/work-queue.js";
import { parseOutcome, briefFor } from "../src/gobidgroup/work-agent.js";
import { runWorkLoop, type ItemOutcome, type LoopEvent } from "../src/gobidgroup/work-runner.js";

const T0 = 1_700_000_000_000;
const MIN = 60_000;

function seed(n: number, now = T0): WorkItem[] {
  return Array.from({ length: n }, (_, i) => makeItem(`w${i + 1}`, {
    title: `unita ${i + 1}`,
    brief: `fai la cosa numero ${i + 1} e verificala coi test`,
  }, now + i));
}

test("coda: un item nasce pronto e la rivendicazione consuma un tentativo", () => {
  const items = seed(2);
  assert.equal(items[0]?.state, "ready");
  assert.equal(items[0]?.attempts, 0);

  const first = claim(items, "runner-a", T0 + MIN, 5 * MIN);
  assert.equal(first.item?.id, "w1");
  assert.equal(first.item?.state, "leased");
  assert.equal(first.item?.owner, "runner-a");
  assert.equal(first.item?.leaseUntil, T0 + MIN + 5 * MIN);
  assert.equal(first.item?.attempts, 1);

  const second = claim(first.items, "runner-b", T0 + MIN, 5 * MIN);
  assert.equal(second.item?.id, "w2");
  assert.deepEqual(counts(second.items), { ready: 0, leased: 2, done: 0, blocked: 0, total: 2 });
});

test("coda: il lease scaduto torna disponibile, ed esaurito diventa bloccato col motivo", () => {
  let items: readonly WorkItem[] = seed(1);
  items = claim(items, "morto", T0, 2 * MIN).items;
  items = expire(items, T0 + MIN);
  assert.equal(items[0]?.state, "leased", "prima della scadenza non si toglie a nessuno");
  items = expire(items, T0 + 3 * MIN);
  assert.equal(items[0]?.state, "ready", "dopo la scadenza torna in coda");
  assert.equal(items[0]?.owner, undefined);
  assert.equal(items[0]?.attempts, 1);

  for (const round of [1, 2]) {
    items = claim(items, `morto-${round}`, T0 + round * 10 * MIN, 2 * MIN).items;
    items = expire(items, T0 + round * 10 * MIN + 3 * MIN);
  }
  assert.equal(items[0]?.attempts, 3);
  assert.equal(items[0]?.state, "blocked");
  assert.match(String(items[0]?.reason), /nessun segno di vita dopo 3 tentativi/);
  assert.ok((items[0]?.log?.length ?? 0) >= 4);
});

test("coda: il battito tiene il lease vivo mentre l unita lavora legittimamente", () => {
  let items: readonly WorkItem[] = seed(1);
  items = claim(items, "vivo", T0, 2 * MIN).items;
  items = heartbeat(items, "w1", "vivo", T0 + MIN, 2 * MIN);
  items = expire(items, T0 + 2 * MIN + 1);
  assert.equal(items[0]?.state, "leased", "chi batte il cuore non viene interrotto");
  items = heartbeat(items, "w1", "impostore", T0 + 3 * MIN, 10 * MIN);
  items = expire(items, T0 + 4 * MIN);
  assert.equal(items[0]?.state, "ready");
});

test("coda: le dipendenze bloccano la rivendicazione finche non sono concluse", () => {
  const base = seed(2);
  const dependent = makeItem("w3", {
    title: "dipende",
    brief: "questa unita ha bisogno che w1 e w2 siano concluse",
    after: ["w1", "w2"],
  }, T0 + 10);
  let items: readonly WorkItem[] = [...base, dependent];
  assert.deepEqual(claimable(items).map((item) => item.id), ["w1", "w2"]);
  items = completeItem(items, "w1", T0 + MIN, ["file toccato: a.ts"]);
  assert.deepEqual(claimable(items).map((item) => item.id), ["w2"]);
  items = completeItem(items, "w2", T0 + 2 * MIN);
  assert.deepEqual(claimable(items).map((item) => item.id), ["w3"]);
  assert.deepEqual(items.find((item) => item.id === "w1")?.evidence, ["file toccato: a.ts"]);
});

test("coda: un fallimento dichiarato porta il motivo al tentativo successivo", () => {
  let items: readonly WorkItem[] = seed(1);
  items = claim(items, "runner", T0, 5 * MIN).items;
  items = failItem(items, "w1", T0 + MIN, "i test E2E non passano: timeout su login");
  assert.equal(items[0]?.state, "ready");
  assert.match(String(items[0]?.reason), /timeout su login/);
  const brief = briefFor(items[0]!);
  assert.match(brief, /TENTATIVO PRECEDENTE FALLITO/);
  assert.match(brief, /timeout su login/);
});

test("coda: persistenza atomica, e una coda illeggibile non diventa una coda cancellata", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-wq-"));
  const queue = WorkQueue.open(dir, "progetto");
  const item = queue.add({ title: "prima unita", brief: "abbastanza lunga da essere accettata" });
  assert.equal(item.id, "w1");
  queue.add({ title: "seconda", brief: "anche questa abbastanza lunga da passare" });
  const claimed = queue.claim("runner", 5 * MIN);
  assert.equal(claimed?.id, "w1");

  const reopened = WorkQueue.open(dir, "progetto");
  assert.deepEqual(reopened.counts(), { ready: 1, leased: 1, done: 0, blocked: 0, total: 2 });
  assert.equal(reopened.items().find((i) => i.id === "w1")?.owner, "runner");
  assert.equal(reopened.add({ title: "terza", brief: "un brief sufficientemente descrittivo" }).id, "w3");
  const raw = readFileSync(join(dir, "work-queue", "progetto.json"), "utf8");
  assert.match(raw, /"nextSeq": 4/);
  assert.ok(!raw.includes("\"owner\": null"), "un lease nullo non deve comparire");
  assert.equal(WorkQueue.open(dir, "altro").counts().total, 0);
});

test("esito: le due righe convenute, e chi non le scrive risulta non dichiarato", () => {
  const ok = parseOutcome("ho lavorato\nESITO: ok\nPROVE: src/a.ts modificato; npm test verde");
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.evidence, ["src/a.ts modificato", "npm test verde"]);

  const ko = parseOutcome("ESITO: fallito la build non compila\nPROVE: log allegato");
  assert.equal(ko.ok, false);
  assert.match(String(ko.reason), /la build non compila/);

  const muto = parseOutcome("ho finito, credo");
  assert.equal(muto.ok, false);
  assert.match(String(muto.reason), /esito non dichiarato/);

  const ultima = parseOutcome("ESITO: fallito primo tentativo\nripasso\nESITO: ok\nPROVE: fatto");
  assert.equal(ultima.ok, true);
});


function loopHarness(items: readonly { title: string; brief: string }[]) {
  const dir = mkdtempSync(join(tmpdir(), "talos-loop-"));
  const queue = WorkQueue.open(dir, "loop");
  for (const item of items) queue.add(item);
  const events: LoopEvent[] = [];
  return { dir, queue, events, onEvent: (event: LoopEvent) => events.push(event) };
}

test("ciclo: consuma la coda, un agente nuovo per unita, e si ferma a coda vuota", async () => {
  const h = loopHarness([
    { title: "uno", brief: "brief abbastanza lungo per la prima unita" },
    { title: "due", brief: "brief abbastanza lungo per la seconda unita" },
  ]);
  const seen: string[] = [];
  const report = await runWorkLoop({
    queue: h.queue,
    runItem: async (item) => { seen.push(item.id); return { ok: true, evidence: [`${item.id} fatto`] }; },
    onEvent: h.onEvent,
  }, { leaseMs: 5 * MIN });

  assert.deepEqual(seen, ["w1", "w2"], "una unita per volta, in ordine");
  assert.equal(report.why, "coda-vuota");
  assert.equal(report.done, 2);
  assert.deepEqual(h.queue.counts(), { ready: 0, leased: 0, done: 2, blocked: 0, total: 2 });
  assert.deepEqual(h.queue.items()[0]?.evidence, ["w1 fatto"]);
});

test("ciclo: la verifica esterna e l arbitro, non l opinione dell unita", async () => {
  const h = loopHarness([{ title: "uno", brief: "brief abbastanza lungo per questa unita" }]);
  let gateCalls = 0;
  const report = await runWorkLoop({
    queue: h.queue,
    runItem: async () => ({ ok: true, evidence: ["ho fatto tutto"] }),
    verify: async () => { gateCalls += 1; return { ok: false, log: "FAIL src/a.test.ts\n2 test rossi" }; },
    onEvent: h.onEvent,
  }, { leaseMs: 5 * MIN, maxItems: 10 });

  assert.equal(gateCalls, 3, "il gate gira a ogni tentativo");
  assert.equal(report.blocked, 1);
  assert.equal(report.retried, 2);
  const item = h.queue.items()[0]!;
  assert.equal(item.state, "blocked");
  assert.match(String(item.reason), /verifica fallita/);
  assert.match(String(item.reason), /2 test rossi/, "il log del gate arriva a chi riprova");
});

test("ciclo: un'unita che esplode non ferma il ciclo, e due di fila lo fermano", async () => {
  const h = loopHarness([
    { title: "uno", brief: "brief abbastanza lungo per la prima unita" },
    { title: "due", brief: "brief abbastanza lungo per la seconda unita" },
    { title: "tre", brief: "brief abbastanza lungo per la terza unita" },
  ]);
  let calls = 0;
  const report = await runWorkLoop({
    queue: h.queue,
    runItem: async (): Promise<ItemOutcome> => {
      calls += 1;
      if (calls === 1) return { ok: true };
      throw new Error("provider non raggiungibile");
    },
    onEvent: h.onEvent,
  }, { leaseMs: 5 * MIN, maxItems: 10 });

  assert.equal(report.done, 1, "la prima unita passa");
  assert.equal(report.why, "errore-ripetuto", "due guasti di fila fermano l'impianto");
  const tally = h.queue.counts();
  assert.ok(tally.ready >= 1, JSON.stringify(tally));
});

test("ciclo: rispetta il tetto di unita e la scadenza", async () => {
  const h = loopHarness([1, 2, 3, 4, 5].map((n) => ({
    title: `unita ${n}`,
    brief: `brief abbastanza lungo per l unita numero ${n}`,
  })));
  const capped = await runWorkLoop({
    queue: h.queue,
    runItem: async () => ({ ok: true }),
  }, { maxItems: 2, leaseMs: 5 * MIN });
  assert.equal(capped.why, "budget-item");
  assert.equal(capped.done, 2);

  let clock = T0;
  const expired = await runWorkLoop({
    queue: h.queue,
    runItem: async () => { clock += 10 * MIN; return { ok: true }; },
    now: () => clock,
  }, { deadline: T0 + 15 * MIN, leaseMs: 5 * MIN, maxItems: 10 });
  assert.equal(expired.why, "scadenza");
  assert.ok(expired.done >= 1 && expired.done <= 2, `unita concluse: ${expired.done}`);
});

test("ciclo: interrotto dall esterno lascia la coda coerente", async () => {
  const h = loopHarness([
    { title: "uno", brief: "brief abbastanza lungo per la prima unita" },
    { title: "due", brief: "brief abbastanza lungo per la seconda unita" },
  ]);
  const controller = new AbortController();
  const report = await runWorkLoop({
    queue: h.queue,
    runItem: async (item) => { if (item.id === "w1") controller.abort(); return { ok: true }; },
  }, { signal: controller.signal, leaseMs: 5 * MIN, maxItems: 10 });
  assert.equal(report.why, "interrotto");
  assert.equal(report.done, 1);
  const tally = h.queue.counts();
  assert.equal(tally.leased, 0);
  assert.equal(tally.ready, 1);
});

test("formato: la coda si legge in una schermata", () => {
  let items: readonly WorkItem[] = seed(2);
  items = claim(items, "runner-a", T0, 5 * MIN).items;
  items = failItem(items, "w2", T0 + MIN, "manca la libreria");
  const text = formatQueue(items);
  assert.match(text, /2 item · 1 pronti · 1 in corso/);
  assert.match(text, /w1 \[leased:runner-a\]/);
  assert.match(text, /tentativi 1\/3/);
  assert.match(text, /w2 \[ready\].*manca la libreria/);
  assert.equal(formatQueue([]), "coda vuota");
});


test("runner reale: ogni unita apre una sessione NUOVA, la memoria resta condivisa", async () => {
  const { buildConfig } = await import("../src/core/config.js");
  const { Session } = await import("../src/core/session.js");
  const { ToolRegistry } = await import("../src/tools/registry.js");
  const { createFreshAgentRunner } = await import("../src/gobidgroup/work-agent.js");
  type CompleteInput = import("../src/core/types.js").CompleteInput;

  const env = {
    HOME: mkdtempSync(join(tmpdir(), "talos-wr-home-")),
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_CTX_LEARN: "0",
    TALOS_ROOM_COMPACT: "never",
  } as NodeJS.ProcessEnv;
  const cwd = mkdtempSync(join(tmpdir(), "talos-wr-"));
  const config = buildConfig({ cwd, env });

  const sizes: number[] = [];
  const briefs: string[] = [];
  const provider = {
    id: "fake",
    models: [],
    async complete(input: CompleteInput) {
      sizes.push(input.messages.length);
      briefs.push(input.messages.map((m) => m.content
        .filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join(" ")).join(" | "));
      return { text: "ESITO: ok\nPROVE: verificato coi test", toolCalls: [], stopReason: "end" as const };
    },
  };

  const dir = config.sessionDir;
  const queue = WorkQueue.open(dir, "reale");
  queue.add({ title: "prima", brief: "sistema il modulo alfa e verifica coi test" });
  queue.add({ title: "seconda", brief: "sistema il modulo beta e verifica coi test" });

  const base = {
    provider,
    tools: new ToolRegistry(),
    session: Session.create(dir, "orchestratore"),
    config,
    env,
    confirm: async () => true,
  };
  const report = await runWorkLoop({
    queue,
    runItem: createFreshAgentRunner(base, { memoryScopeId: "progetto-condiviso" }),
  }, { leaseMs: 5 * MIN });

  assert.equal(report.done, 2);
  assert.equal(sizes.length, 2);
  assert.equal(sizes[0], sizes[1], `contesto per unita: ${JSON.stringify(sizes)}`);
  assert.match(String(briefs[0]), /modulo alfa/);
  assert.doesNotMatch(String(briefs[1]), /modulo alfa/, "la seconda unita non vede la prima");
  assert.match(String(briefs[1]), /modulo beta/);
  assert.deepEqual(queue.items()[0]?.evidence, ["verificato coi test"]);
  assert.equal(base.session.history().length, 0);
});

test("runner reale: un errore del provider non e un fallimento dell unita", async () => {
  const { buildConfig } = await import("../src/core/config.js");
  const { Session } = await import("../src/core/session.js");
  const { ToolRegistry } = await import("../src/tools/registry.js");
  const { createFreshAgentRunner } = await import("../src/gobidgroup/work-agent.js");

  const env = {
    HOME: mkdtempSync(join(tmpdir(), "talos-wr2-home-")),
    TALOS_NO_GLOBAL_CONFIG: "1",
    TALOS_CTX_LEARN: "0",
    TALOS_ROOM_COMPACT: "never",
  } as NodeJS.ProcessEnv;
  const cwd = mkdtempSync(join(tmpdir(), "talos-wr2-"));
  const config = buildConfig({ cwd, env });
  const provider = {
    id: "fake",
    models: [],
    async complete() {
      return { text: "429 troppe richieste", toolCalls: [], stopReason: "error" as const };
    },
  };
  const queue = WorkQueue.open(config.sessionDir, "errori");
  queue.add({ title: "unita", brief: "un brief abbastanza lungo da essere accettato" });
  const base = {
    provider, tools: new ToolRegistry(), config, env,
    session: Session.create(config.sessionDir, "orch2"), confirm: async () => true,
  };
  const report = await runWorkLoop({
    queue,
    runItem: createFreshAgentRunner(base),
  }, { leaseMs: 5 * MIN, maxItems: 3 });

  assert.equal(report.done, 0);
  const item = queue.items()[0]!;
  assert.match(String(item.reason), /interrotta dal provider/);
  assert.equal(item.state, "blocked", "esauriti i tentativi resta bloccato, non in un ciclo infinito");
});

test("cli: --work e i suoi flag, con i budget validati", async () => {
  const { parseCliArgs, CliArgumentError, cliHelp } = await import("../src/core/cli-args.js");
  const args = parseCliArgs(["--work", "--work-scope", "progetto", "--work-verify", "npm test", "--work-max", "5"]);
  assert.equal(args.mode, "work");
  assert.equal(args.workScope, "progetto");
  assert.equal(args.workVerify, "npm test");
  assert.equal(args.workMax, 5);
  assert.equal(parseCliArgs(["--work-list"]).workList, true);
  assert.equal(parseCliArgs(["--work-minutes", "90"]).workMinutes, 90);
  assert.throws(() => parseCliArgs(["--work-max", "0"]), CliArgumentError);
  assert.throws(() => parseCliArgs(["--work-minutes", "meta"]), CliArgumentError);
  assert.equal(parseCliArgs(["--work", "--json"]).json, true);
  assert.throws(() => parseCliArgs(["--work", "--print"]), CliArgumentError);
  assert.match(cliHelp(), /LAVORO AUTONOMO/);
});
