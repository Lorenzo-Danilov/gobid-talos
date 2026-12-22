import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Harness } from "../src/core/bootstrap.js";
import type { CompletionRequest, Message, ModelTurn } from "../src/core/types.js";
import { finishOpenWork, type EndOfWork, type EndOfWorkNotice } from "../src/gobidgroup/end-of-work.js";
import { finishPrintedWork } from "../src/gobidgroup/print-end-of-work.js";
import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";
import { GobidGroupRuntime } from "../src/gobidgroup/runtime.js";

const BIG_GOAL = "Costruisci il gestionale\ncon login\ncon ordini\ncon fatture";
const GO = '{"decision":"continue","reason":"serve","nextAction":"completa"}';
const history: Message[] = [{ role: "assistant", content: [{ type: "text", text: "fatto" }] }];

function fixture(t: { after(fn: () => void): void }, answer: (request: CompletionRequest) => string | Partial<ModelTurn>) {
  const sessionDir = mkdtempSync(join(tmpdir(), "talos-end-of-work-"));
  t.after(() => rmSync(sessionDir, { recursive: true, force: true }));
  const provider = { id: "fixture", models: [], complete: async (request: CompletionRequest): Promise<ModelTurn> => {
    const reply = answer(request);
    return { text: "", toolCalls: [], stopReason: "end", ...(typeof reply === "string" ? { text: reply } : reply) };
  } };
  const harness = { config: { cwd: sessionDir, sessionDir, model: "fixture/model", maxTokens: 1000 }, session: { id: "s1", history: () => history },
    providers: { resolve: () => ({ provider, modelId: "model" }) } } as unknown as Harness;
  const notices: EndOfWorkNotice[] = [], prompts: string[] = [];
  const work = (patch: Partial<EndOfWork> = {}): EndOfWork => ({ harness, plan: new GobidGroupRuntime(sessionDir, "sticky"), sessionId: "s1", request: "lavora",
    env: {}, signal: new AbortController().signal, notify: notice => notices.push(notice),
    resume: async prompt => { prompts.push(prompt); return true; }, ...patch });
  return { harness, notices, prompts, work, store: () => GobidGroupPlanStore.open(sessionDir, "s1") };
}

const judgesGoal = (request: CompletionRequest): boolean => request.system.startsWith("# Critico");

test("without open tasks or a large goal nothing is asked to the model", async t => {
  const f = fixture(t, () => { throw new Error("unexpected call"); });
  await finishOpenWork(f.work({ goal: "ciao" }));
  assert.deepEqual([f.notices, f.prompts], [[], []]);
});

test("open tasks resume the work at most twice and stop once they are done", async t => {
  const f = fixture(t, () => GO);
  f.store().setCastle("ui", "Interfaccia", ["Costruisci", "Verifica"]);
  await finishOpenWork(f.work());
  assert.equal(f.prompts.length, 2);
  assert.match(f.prompts[0]!, /GOBIDGROUP_VALIDAZIONE/);

  f.prompts.length = 0;
  await finishOpenWork(f.work({ resume: async prompt => {
    f.prompts.push(prompt);
    for (const task of f.store().castle("ui")!.tasks) f.store().mark("ui", task.id, "completed", "test verdi");
    return true;
  } }));
  assert.equal(f.prompts.length, 1);
});

test("open tasks never resume without an explicit decision", async t => {
  for (const [answer, unavailable] of [['{"decision":"stop","reason":"basta"}', false], ["boh", true], [{ text: GO, stopReason: "max_tokens" as const }, true]] as const) {
    const f = fixture(t, () => answer);
    f.store().setCastle("ui", "Interfaccia", ["Costruisci"]);
    await finishOpenWork(f.work({ goal: BIG_GOAL }));
    assert.equal(f.prompts.length, 0);
    assert.equal(f.notices.length, 1);
    assert.equal(f.notices[0]!.type === "stopped" && f.notices[0]!.unavailable, unavailable);
  }
});

test("a large goal is checked, resumed with the missing parts and checked again", async t => {
  let checks = 0;
  const f = fixture(t, request => !judgesGoal(request) ? GO : ++checks === 1 ? '{"complete":false,"missing":["fatture"]}' : '{"complete":true,"missing":[]}');
  await finishOpenWork(f.work({ goal: BIG_GOAL }));
  assert.equal(checks, 2);
  assert.equal(f.prompts.length, 1);
  assert.match(f.prompts[0]!, /fatture/);
  assert.deepEqual(f.notices.filter(notice => notice.type === "goal_check").map(notice => notice.type === "goal_check" && notice.running), [true, false, true, false]);
});

test("a truncated goal check is reported as uncertain, not as complete", async t => {
  const f = fixture(t, () => ({ text: '{"complete":true,"missing":[]}', stopReason: "max_tokens" }));
  await finishOpenWork(f.work({ goal: BIG_GOAL }));
  assert.match(f.notices.map(notice => notice.type === "goal_uncertain" ? notice.reason : "").join(""), /troncata/);
  assert.equal(f.prompts.length, 0);
});

test("a failed resume, an abort and the off switch all end the checks", async t => {
  const failed = fixture(t, request => judgesGoal(request) ? '{"complete":false,"missing":["login"]}' : GO);
  let resumes = 0;
  await finishOpenWork(failed.work({ goal: BIG_GOAL, resume: async () => { resumes++; return false; } }));
  assert.equal(resumes, 1);
  const silent = fixture(t, () => { throw new Error("unexpected call"); });
  silent.store().setCastle("ui", "Interfaccia", ["Costruisci"]);
  await finishOpenWork(silent.work({ goal: BIG_GOAL, signal: AbortSignal.abort() }));
  const off = fixture(t, () => { throw new Error("unexpected call"); });
  await finishOpenWork(off.work({ goal: BIG_GOAL, env: { TALOS_COMPLETENESS: "0" } }));
  assert.deepEqual([silent.notices, off.notices], [[], []]);
});

test("print mode runs the same checks and reports them on its own channel", async t => {
  const f = fixture(t, () => GO), lines: string[] = [], prompts: string[] = [];
  f.store().setCastle("ui", "Interfaccia", ["Costruisci"]);
  await finishPrintedWork({ harness: f.harness, prompt: "lavora", env: {}, signal: new AbortController().signal,
    write: line => lines.push(line), resume: async prompt => { prompts.push(prompt); return true; } });
  assert.equal(prompts.length, 2);
  assert.match(lines[0]!, /attivita da completare: .*\(0\/1\)/);
});
