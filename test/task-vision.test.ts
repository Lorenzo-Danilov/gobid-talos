import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import type { Harness } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { CompletionRequest, ModelTurn, ToolContext } from "../src/core/types.js";
import { finishOpenWork, type EndOfWork } from "../src/gobidgroup/end-of-work.js";
import { GobidGroupRuntime } from "../src/gobidgroup/runtime.js";
import { blockingCriteria, currentVision, openVisionBlock, reviseObjective } from "../src/gobidgroup/task-vision.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { gobidgroupVisionTool } from "../src/tools/vision-tool.js";

const PROPOSAL = { goal: "Gestionale ordini", value: "Chi vende non usa piu' i fogli", requirements: [
  { text: "Accesso", priority: "must", criteria: ["login con email", "sessione che scade"] },
  { text: "Esportazione", priority: "should", criteria: ["scarica CSV"] },
  { text: "Tema scuro", priority: "could", criteria: ["interruttore tema"] },
] };
const BIG = "Costruisci il gestionale\ncon login\ncon ordini\ncon fatture";
const proof = (...ids: string[]) => ({ met: ids.map(id => ({ id, evidence: "test verdi" })) });

function room(t: { after(fn: () => void): void }) {
  const sessionDir = mkdtempSync(join(tmpdir(), "talos-vision-"));
  t.after(() => rmSync(sessionDir, { recursive: true, force: true }));
  const use = async (input: Record<string, unknown>, patch: Partial<ToolContext> = {}) => {
    const out = await gobidgroupVisionTool.handler(input, { sessionDir, sessionId: "s1", env: {}, ...patch } as ToolContext);
    return typeof out === "string" ? { output: out, isError: false } : { output: out.output, isError: out.isError === true };
  };
  return { sessionDir, use };
}

test("the vision is agreed, survives on disk and closes criteria only with evidence", async t => {
  const { sessionDir, use } = room(t);
  assert.equal((await use(PROPOSAL)).isError, false);
  assert.deepEqual(currentVision(sessionDir, "s1")!.readiness.map(item => item.id), ["R1.1", "R1.2", "R2.1", "R3.1"]);
  assert.equal((await use({ met: [{ id: "R1.1" }] })).isError, true);
  assert.match((await use(proof("R9.9"))).output, /inesistenti: R9\.9/);
  await use(proof("r1.1", "R1.2"));
  const vision = currentVision(sessionDir, "s1")!;
  assert.equal(vision.features[0]!.status, "built");
  assert.equal(vision.readiness[0]!.evidence, "test verdi");
  assert.deepEqual(blockingCriteria(vision).map(item => item.id), ["R2.1"]);
  await use({ reopen: ["R1.2"] });
  assert.equal(currentVision(sessionDir, "s1")!.features[0]!.status, "agreed");
});

test("agreeing it again keeps what was proven, closing removes it, collaborators cannot touch it", async t => {
  const { sessionDir, use } = room(t);
  await use(PROPOSAL);
  await use(proof("R1.1"));
  await use({ ...PROPOSAL, requirements: [{ text: "Fatture", criteria: ["PDF"] }, ...PROPOSAL.requirements] });
  const kept = currentVision(sessionDir, "s1")!.readiness.filter(item => item.met);
  assert.deepEqual(kept.map(item => [item.id, item.evidence]), [["R2.1", "test verdi"]]);
  assert.equal((await use({ close: true }, { kingdom: { id: "k", self: "w" } } as Partial<ToolContext>)).isError, true);
  await use({ close: true });
  assert.equal(currentVision(sessionDir, "s1"), undefined);
  assert.equal(openVisionBlock(undefined), "");
});

test("only essential requirements reopen a goal that is otherwise complete", async t => {
  const { sessionDir, use } = room(t);
  await use(PROPOSAL);
  const open = reviseObjective(currentVision(sessionDir, "s1")!, []);
  assert.deepEqual([open.reopen, open.residuals[0]!.requirementId], [true, "R1"]);
  await use(proof("R1.1", "R1.2"));
  assert.equal(reviseObjective(currentVision(sessionDir, "s1")!, []).complete, true);
  assert.equal(reviseObjective(currentVision(sessionDir, "s1")!, ["non parte"]).reopen, true);
});

function closing(sessionDir: string, answers: readonly string[]) {
  const asked: string[] = [], prompts: string[] = [];
  const provider = { id: "fixture", models: [], complete: async (request: CompletionRequest): Promise<ModelTurn> => {
    const judge = request.system.startsWith("# Critico");
    if (judge) asked.push(JSON.stringify(request.messages));
    return { text: judge ? answers[Math.min(asked.length, answers.length) - 1]! : '{"decision":"continue","reason":"serve","nextAction":"completa"}', toolCalls: [], stopReason: "end" };
  } };
  const harness = { config: { cwd: sessionDir, sessionDir, model: "fixture/model", maxTokens: 1000 }, session: { id: "s1", history: () => [] },
    providers: { resolve: () => ({ provider, modelId: "model" }) } } as unknown as Harness;
  const work = (patch: Partial<EndOfWork> = {}): EndOfWork => ({ harness, plan: new GobidGroupRuntime(sessionDir, "sticky"), sessionId: "s1", request: "lavora", env: {}, startedAt: 0,
    signal: new AbortController().signal, notify: () => {}, resume: async prompt => { prompts.push(prompt); return true; }, ...patch });
  return { asked, prompts, work };
}

test("at the end the critic sees the vision, stores what is proven and resumes from what is open", async t => {
  const { sessionDir, use } = room(t);
  await use(PROPOSAL);
  const f = closing(sessionDir, ['{"complete":false,"missing":[],"met":[{"id":"R1.1","evidence":"login provato"}]}',
    '{"complete":true,"missing":[],"met":[{"id":"R1.2","evidence":"scadenza provata"}]}']);
  await finishOpenWork(f.work());
  assert.match(f.asked[0]!, /Gestionale ordini[\s\S]*sessione che scade/);
  assert.equal(f.prompts.length, 1);
  assert.match(f.prompts[0]!, /REVISIONE_OBIETTIVO[\s\S]*sessione che scade/);
  assert.doesNotMatch(f.prompts[0]!, /login con email/);
  assert.equal(currentVision(sessionDir, "s1")!.features[0]!.status, "built");
});

test("open requirements share the existing cap, and an old or disabled vision asks nothing", async t => {
  const { sessionDir, use } = room(t);
  await use(PROPOSAL);
  const stuck = closing(sessionDir, ['{"complete":true,"missing":[]}']);
  await finishOpenWork(stuck.work());
  assert.deepEqual([stuck.asked.length, stuck.prompts.length], [2, 2]);
  const quiet = closing(sessionDir, ["{}"]);
  for (const patch of [{ startedAt: Date.now() + 60_000 }, { env: { TALOS_REQUIREMENTS: "0" } }, { env: { TALOS_OBJECTIVE_REVISION: "off" } }] as Partial<EndOfWork>[]) await finishOpenWork(quiet.work(patch));
  assert.deepEqual([quiet.asked.length, quiet.prompts.length], [0, 0]);
});

async function converse(prompt: string, before: (sessionDir: string, sessionId: string) => Promise<unknown>, extra: Record<string, string> = {}, permMode?: "plan"): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "vision-turn-"));
  try {
    const env = { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_AUTO_TITLE: "0", ...extra };
    const config = { ...buildConfig({ cwd: root, env }), model: "fixture/model", sessionDir: join(root, "sessions"), ...(permMode ? { permMode } : {}) };
    const tools = new ToolRegistry(), session = Session.create(config.sessionDir);
    tools.register(gobidgroupVisionTool);
    await before(config.sessionDir, session.id);
    let seen = "";
    const provider = { id: "fixture", models: [], complete: async (request: CompletionRequest): Promise<ModelTurn> => {
      seen ||= JSON.stringify([request.turnContext, request.messages]);
      return { text: "fatto", stopReason: "end", toolCalls: [] };
    } };
    await runTurn({ provider, config, session, tools, env, confirm: async () => true }, prompt, () => {}, new AbortController().signal);
    return seen;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("the open vision reaches the model with the default settings", { timeout: 60_000 }, async () => {
  const seen = await converse("continua", (sessionDir, sessionId) => gobidgroupVisionTool.handler(PROPOSAL, { sessionDir, sessionId, env: {} } as ToolContext) as Promise<unknown>);
  assert.match(seen, /GOBIDGROUP_VISION[\s\S]*Gestionale ordini[\s\S]*R1\.1/);
  assert.doesNotMatch(seen, /TALOS_VISION/);
});

test("only a broad request without a vision invites to agree one", { timeout: 60_000 }, async () => {
  const none = async () => undefined;
  assert.match(await converse(BIG, none), /TALOS_VISION/);
  assert.doesNotMatch(await converse("ciao", none), /TALOS_VISION/);
  assert.doesNotMatch(await converse(BIG, none, { TALOS_REQUIREMENTS: "off" }), /TALOS_VISION/);
  assert.doesNotMatch(await converse(BIG, none, {}, "plan"), /TALOS_VISION/);
});
