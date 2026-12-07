import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MemoryStore, type MemoryEvent } from "./memory-store.js";
import {
  buildPatchPlanBlock,
  createPatchPlan,
  parsePatchPlan,
  patchPlanSummary,
  patchPlanToJSON,
  patchPlanVerification,
  updatePatchPlan,
  validatePatchPlan,
  type PatchPlan,
  type PatchPlanDraft,
  type PatchPlanStatus,
  type PatchTest,
  type TestStatus,
} from "./patch-plan.js";


export class GobidGroupPatchPlanStore {
  private plans: Record<string, PatchPlan> = {};
  private seq = 0;

  private constructor(private readonly file: string, private readonly memory: MemoryStore) {}

  static open(sessionDir: string, sessionId: string): GobidGroupPatchPlanStore {
    const store = new GobidGroupPatchPlanStore(
      join(sessionDir, `${sessionId}.patches.json`),
      MemoryStore.open(sessionDir, sessionId),
    );
    if (existsSync(store.file)) {
      try {
        const raw = JSON.parse(readFileSync(store.file, "utf8")) as Record<string, unknown>;
        const out: Record<string, PatchPlan> = {};
        for (const [planId, val] of Object.entries(raw ?? {})) {
          const parsed = parsePatchPlan(JSON.stringify(val));
          if (parsed) out[planId] = { ...parsed, id: parsed.id || planId };
        }
        store.plans = out;
        store.seq = highestSeq(Object.keys(out));
      } catch {
      }
    }
    return store;
  }


  has(planId: string): boolean {
    return Boolean(this.plans[planId.trim()]);
  }

  get(planId: string): PatchPlan | undefined {
    return this.plans[planId.trim()];
  }

  all(): readonly PatchPlan[] {
    return Object.values(this.plans);
  }

  list(status?: PatchPlanStatus): readonly PatchPlan[] {
    const out = Object.values(this.plans);
    return status ? out.filter((p) => p.status === status) : out;
  }

  nextId(): string {
    let n = this.seq + 1;
    while (this.plans[`P${n}`]) n += 1;
    return `P${n}`;
  }


  create(draft: PatchPlanDraft, opts?: { readonly now?: string }): PatchPlan {
    const id = (draft.id ?? "").trim() || this.nextId();
    const plan = createPatchPlan({ ...draft, id, status: draft.status ?? "draft" }, opts);
    return this.save(plan, "patch.plan.created");
  }

  update(
    planId: string,
    patch: Partial<Pick<PatchPlan, "goal" | "status" | "files" | "contracts" | "risks" | "tests" | "taskRef">>,
    opts?: { readonly now?: string },
  ): PatchPlan | undefined {
    const cur = this.plans[planId.trim()];
    if (!cur) return undefined;
    return this.save(updatePatchPlan(cur, patch, opts), "patch.plan.updated");
  }

  private transition(planId: string, status: PatchPlanStatus, type: string): PatchPlan | undefined {
    const cur = this.plans[planId.trim()];
    if (!cur) return undefined;
    return this.save(updatePatchPlan(cur, { status }), type);
  }

  approve(planId: string): PatchPlan | undefined {
    return this.transition(planId, "approved", "patch.plan.approved");
  }

  markApplied(planId: string): PatchPlan | undefined {
    return this.transition(planId, "applied", "patch.plan.applied");
  }

  abandon(planId: string): PatchPlan | undefined {
    return this.transition(planId, "abandoned", "patch.plan.abandoned");
  }

  recordTest(planId: string, testId: string, status: TestStatus, text?: string): PatchPlan | undefined {
    const cur = this.plans[planId.trim()];
    if (!cur) return undefined;
    const tid = testId.trim();
    let found = false;
    const tests: PatchTest[] = cur.tests.map((t) => {
      if (t.id.toLowerCase() === tid.toLowerCase()) {
        found = true;
        return { ...t, status, ...(text ? { text } : {}) };
      }
      return t;
    });
    if (!found) tests.push({ id: tid || `T${cur.tests.length + 1}`, text: text ?? tid, status });
    return this.save(updatePatchPlan(cur, { tests }), "patch.plan.test");
  }

  markVerified(planId: string): PatchPlan | undefined {
    const cur = this.plans[planId.trim()];
    if (!cur) return undefined;
    if (!patchPlanVerification(cur).verified) return cur;
    return this.transition(planId, "verified", "patch.plan.verified");
  }

  remove(planId: string): boolean {
    const id = planId.trim();
    if (!this.plans[id]) return false;
    const { [id]: _drop, ...rest } = this.plans;
    this.plans = rest;
    this.persist();
    this.memory.append({
      type: "patch.plan.removed",
      domain: "patches",
      subject: id,
      summary: `Patch Plan rimosso: ${id}`,
      body: "",
      terms: [id, "patch", "plan", "rimosso"],
      payload: { planId: id },
    });
    return true;
  }

  clear(): void {
    this.plans = {};
    this.seq = 0;
    try {
      if (existsSync(this.file)) rmSync(this.file);
    } catch {
    }
  }


  recall(query: string, limit = 5): readonly PatchPlan[] {
    const hits = this.memory.search(query, { domain: "patches", limit: limit * 3 });
    const seen = new Set<string>();
    const out: PatchPlan[] = [];
    for (const hit of hits) {
      const planId = String((hit.event.payload as { plan?: { id?: string } })?.plan?.id ?? hit.event.subject).trim();
      if (!planId || seen.has(planId)) continue;
      seen.add(planId);
      const plan = this.plans[planId];
      if (plan) out.push(plan);
      if (out.length >= limit) break;
    }
    return out;
  }

  private save(plan: PatchPlan, type: string): PatchPlan {
    const id = plan.id.trim();
    this.plans = { ...this.plans, [id]: { ...plan, id } };
    this.seq = Math.max(this.seq, seqOf(id));
    this.persist();
    this.memory.append(patchEvent(type, this.plans[id]!));
    return this.plans[id]!;
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const ordered: Record<string, unknown> = {};
    for (const [id, p] of Object.entries(this.plans)) {
      ordered[id] = JSON.parse(patchPlanToJSON(p));
    }
    writeFileSync(this.file, JSON.stringify(ordered, null, 2) + "\n", "utf8");
  }
}


function seqOf(id: string): number {
  const m = /^P(\d+)$/i.exec(id.trim());
  return m ? Number(m[1]) : 0;
}

function highestSeq(ids: readonly string[]): number {
  return ids.reduce((max, id) => Math.max(max, seqOf(id)), 0);
}

function patchEvent(type: string, plan: PatchPlan): Omit<MemoryEvent, "id" | "createdAt"> {
  const sum = patchPlanSummary(plan);
  const terms = [
    plan.id,
    plan.status,
    ...plan.goal.split(/\s+/),
    ...plan.files.flatMap((f) => [f.path, f.kind]),
    ...plan.contracts.flatMap((c) => [c.id, c.name, c.impact]),
    ...plan.risks.flatMap((r) => [r.id, r.severity]),
    ...plan.tests.flatMap((t) => [t.id, t.status]),
    "patch", "plan",
  ];
  return {
    type,
    domain: "patches",
    subject: plan.id,
    summary: `[${plan.status}] ${plan.goal}`,
    body: buildPatchPlanBlock(plan),
    terms,
    links: [
      ...(plan.taskRef ? [{ rel: "for", target: plan.taskRef, domain: "plan" }] : []),
      ...plan.files.map((f) => ({ rel: "touches", target: f.path, domain: "files" })),
      ...plan.contracts.map((c) => ({ rel: c.impact, target: c.name, domain: "patches" })),
      ...plan.tests.map((t) => ({ rel: "verified_by", target: t.id, domain: "patches" })),
    ],
    payload: { plan, summary: sum },
  };
}

export {
  buildPatchPlanBlock,
  createPatchPlan,
  isPatchPlanValid,
  parsePatchPlan,
  patchPlanSummary,
  patchPlanToJSON,
  patchPlanVerification,
  validatePatchPlan,
} from "./patch-plan.js";
export type {
  PatchContract,
  PatchFile,
  PatchPlan,
  PatchPlanDraft,
  PatchPlanStatus,
  PatchRisk,
  PatchTest,
} from "./patch-plan.js";
