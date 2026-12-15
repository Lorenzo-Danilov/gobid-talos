import type { Harness } from "../core/bootstrap.js";



export interface CouncilVerdictLike {
  readonly complete?: boolean;
  readonly score?: number;
  readonly unmetRequirements?: readonly string[];
  readonly concerns?: readonly string[];
  readonly summary?: string;
}

export interface RequirementCriterionLike {
  readonly id?: string;
  readonly text: string;
}

export interface RequirementItemLike {
  readonly id?: string;
  readonly text: string;
  readonly priority?: "must" | "should" | "could" | string;
  readonly criteria?: readonly RequirementCriterionLike[];
}

export interface RequirementChecklistLike {
  readonly goal?: string;
  readonly requirements?: readonly RequirementItemLike[];
}


export interface ResidualSubgoal {
  readonly text: string;
  readonly requirementId?: string;
  readonly priority: "must" | "should" | "could";
}

export interface ObjectiveDecision {
  readonly complete: boolean;
  readonly reopen: boolean;
  readonly residuals: readonly ResidualSubgoal[];
  readonly reason: string;
  readonly uncertain?: boolean;
}


export function objectiveRevisionEnabled(env: NodeJS.ProcessEnv): boolean {
  const v = (env["TALOS_OBJECTIVE_REVISION"] ?? "").trim().toLowerCase();
  return !(v === "0" || v === "off" || v === "false" || v === "no");
}

export function objectiveRevisionRounds(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_OBJECTIVE_REVISION_ROUNDS"]);
  return Number.isInteger(n) && n >= 0 ? n : 2;
}

export function objectiveRevisionThreshold(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_OBJECTIVE_REVISION_THRESHOLD"]);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : 0.8;
}


function normMustPriority(p?: string): "must" | "should" | "could" {
  const v = (p ?? "").trim().toLowerCase();
  if (v === "must" || v === "should" || v === "could") return v;
  return "must";
}

function normScore(score?: number): number | undefined {
  if (typeof score !== "number" || !Number.isFinite(score)) return undefined;
  if (score < 0) return 0;
  if (score <= 1) return score;
  if (score <= 100) return score / 100;
  return 1;
}

function dedupeSpaced(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const s = raw.replace(/\s+/g, " ").trim();
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

function indexRequirements(checklist?: RequirementChecklistLike): Map<string, RequirementItemLike> {
  const map = new Map<string, RequirementItemLike>();
  for (const r of checklist?.requirements ?? []) {
    if (r.id) map.set(r.id.trim().toLowerCase(), r);
    if (r.text) map.set(r.text.replace(/\s+/g, " ").trim().toLowerCase(), r);
  }
  return map;
}


export function residualsFromRequirements(
  unmet: readonly string[],
  checklist?: RequirementChecklistLike,
): ResidualSubgoal[] {
  const index = indexRequirements(checklist);
  const out: ResidualSubgoal[] = [];
  const seen = new Set<string>();
  for (const raw of dedupeSpaced(unmet)) {
    const key = raw.toLowerCase();
    const req = index.get(key);
    const text = req?.text ?? raw;
    const dedupeKey = (req?.id ?? text).toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const criteria = (req?.criteria ?? []).map((c) => c.text).filter(Boolean);
    const detail = criteria.length ? `${text} (criteri: ${criteria.join("; ")})` : text;
    out.push({
      text: detail,
      ...(req?.id ? { requirementId: req.id } : {}),
      priority: normMustPriority(req?.priority),
    });
  }
  return out;
}


export function decideObjective(opts: {
  readonly verdict?: CouncilVerdictLike;
  readonly checklist?: RequirementChecklistLike;
  readonly threshold?: number;
}): ObjectiveDecision {
  const { verdict, checklist } = opts;
  const threshold = opts.threshold ?? 0.8;
  const unmet = verdict?.unmetRequirements ?? [];
  const residuals = residualsFromRequirements(unmet, checklist);
  const mustResiduals = residuals.filter((r) => r.priority === "must");
  const score = normScore(verdict?.score);
  const explicitComplete = verdict?.complete === true;

  if (mustResiduals.length) {
    return {
      complete: false,
      reopen: true,
      residuals,
      reason: `concilio: ${mustResiduals.length} requisito/i essenziale/i non soddisfatto/i`,
    };
  }

  if (explicitComplete) {
    return { complete: true, reopen: false, residuals: [], reason: "concilio: task completo" };
  }

  if (score !== undefined && score >= threshold) {
    return {
      complete: true,
      reopen: false,
      residuals: [],
      reason: `concilio: score ${(score * 100).toFixed(0)}% >= soglia ${(threshold * 100).toFixed(0)}%`,
    };
  }

  if (residuals.length) {
    return {
      complete: false,
      reopen: true,
      residuals,
      reason: `concilio: ${residuals.length} requisito/i residuo/i da soddisfare`,
    };
  }

  const reason = verdict?.concerns?.length
    ? "concilio: rilievi presenti ma nessun verdetto verificabile"
    : "concilio: completamento non verificato";
  return { complete: false, reopen: false, residuals: [], reason, uncertain: true };
}


interface RealCouncilVerdict {
  readonly completion?: number;
  readonly approved?: boolean;
  readonly gaps?: readonly string[];
  readonly dissent?: readonly string[];
  readonly summary?: string;
}

export function fromCouncilVerdict(v: RealCouncilVerdict | CouncilVerdictLike): CouncilVerdictLike {
  const real = v as RealCouncilVerdict & CouncilVerdictLike;
  const hasGeneric = real.unmetRequirements !== undefined || real.complete !== undefined;
  if (hasGeneric && real.gaps === undefined && real.approved === undefined) {
    return real;
  }
  const gaps = Array.isArray(real.gaps) ? real.gaps.map(String) : [];
  const dissent = Array.isArray(real.dissent) ? real.dissent.map(String) : [];
  return {
    ...(typeof real.approved === "boolean" ? { complete: real.approved } : {}),
    ...(typeof real.completion === "number" ? { score: real.completion } : {}),
    unmetRequirements: dedupeSpaced([...gaps, ...dissent]),
    ...(dissent.length ? { concerns: dissent } : {}),
    ...(real.summary ? { summary: real.summary } : {}),
  };
}

export function decideFromCouncil(opts: {
  readonly verdict: RealCouncilVerdict | CouncilVerdictLike;
  readonly checklist?: RequirementChecklistLike;
  readonly threshold?: number;
}): ObjectiveDecision {
  return decideObjective({
    verdict: fromCouncilVerdict(opts.verdict),
    checklist: opts.checklist,
    threshold: opts.threshold,
  });
}


export function buildReopenSteer(goal: string, decision: ObjectiveDecision): string {
  const g = goal.replace(/"/g, "'").slice(0, 200);
  const residui = decision.residuals
    .map((r, i) => `(${i + 1}) [${r.priority}] ${r.text}${r.requirementId ? ` <${r.requirementId}>` : ""}`)
    .join(" ; ");
  return `[GOBIDGROUP_REVISIONE_OBIETTIVO]
INDICE
1 = goal
2 = verdetto
3 = residuo
4 = azione

DEFINIZIONI
@goal[reale]: "${g}"
@verdetto[concilio]: ${decision.reason.replace(/"/g, "'")}
@residuo[sotto_obiettivi]: ${residui || "nessuno"}
@azione[riapri]: il task NON e' completo; svolgi i sotto-obiettivi residui, NON ti fermi al verdetto precedente

RELAZIONI
@R1: @verdetto[concilio] -> @residuo[sotto_obiettivi]  [ i requisiti non soddisfatti diventano sotto-obiettivi ]
@R2: @residuo[sotto_obiettivi] -> @azione[riapri]  [ pianifica e completa i residui ]
@R3: @azione[riapri] -> @goal[reale]  [ finche' i requisiti essenziali non sono soddisfatti ]

OUTPUT: riapri l'obiettivo: crea/aggiorna attivita per i sotto-obiettivi residui (priorita' must prima), realizzali col lavoro reale e illuminali con gobidgroup_mark. Concludi solo quando i residui essenziali sono soddisfatti.`;
}

export function objectiveDecisionSummary(d: ObjectiveDecision): string {
  if (d.complete) return `obiettivo completo (${d.reason})`;
  if (d.uncertain) return `obiettivo non verificato (${d.reason})`;
  const must = d.residuals.filter((r) => r.priority === "must").length;
  return `riapri: ${d.residuals.length} residuo/i (${must} must) · ${d.reason}`;
}


const REVISER_SYSTEM = `# Revisore dell'obiettivo
INDICE
1 = goal
2 = verdetto
3 = residuo

DEFINIZIONI
@goal[reale]: l'obiettivo VERO dell'utente
@verdetto[concilio]: giudizio del concilio (completamento, lacune, dissensi)
@residuo[regola]: elenca SOLO sotto-obiettivi ESSENZIALI ancora aperti; niente perfezionismo
@bilancia[chiudi]: se il goal e' soddisfatto nella sostanza, complete=true e residuals=[]

RELAZIONI
@R1: @verdetto[concilio] -> @residuo[regola]  [ trasforma le lacune in sotto-obiettivi ]
@R2: @residuo[regola] -> @goal[reale]  [ solo cio' che serve a soddisfare il goal ]

OUTPUT: SOLO JSON {"complete": bool, "residuals": [{"text": str, "priority": "must|should|could"}]}. Niente prosa, niente markdown.`;

export async function judgeObjectiveRevision(opts: {
  readonly harness: Harness;
  readonly goal: string;
  readonly verdict?: CouncilVerdictLike | RealCouncilVerdict;
  readonly checklist?: RequirementChecklistLike;
  readonly evidence?: string;
  readonly threshold?: number;
  readonly signal: AbortSignal;
}): Promise<ObjectiveDecision> {
  const { harness, goal, checklist, evidence, signal } = opts;
  const verdict = opts.verdict ? fromCouncilVerdict(opts.verdict) : undefined;

  const det = decideObjective({ verdict, checklist, threshold: opts.threshold });
  if (det.reopen) return det;
  const explicit = verdict?.complete === true || (normScore(verdict?.score) ?? 0) >= (opts.threshold ?? 0.8);
  if (explicit) return det;

  const resolved = harness.providers.resolve(harness.config.model);
  if (!resolved) return det;
  const reqBlock = (checklist?.requirements ?? [])
    .map((r) => `- [${normMustPriority(r.priority)}] ${r.text}`)
    .join("\n");
  const user = `GOAL dell'utente:\n${goal}\n\n` +
    (verdict?.summary ? `VERDETTO concilio:\n${verdict.summary}\n\n` : "") +
    (verdict?.concerns?.length ? `RILIEVI:\n${verdict.concerns.join("\n")}\n\n` : "") +
    (reqBlock ? `REQUISITI:\n${reqBlock}\n\n` : "") +
    (evidence ? `LAVORO SVOLTO:\n${evidence.slice(0, 3000)}\n\n` : "") +
    `Restano sotto-obiettivi ESSENZIALI da svolgere per soddisfare il goal? ` +
    `Rispondi SOLO JSON {"complete": bool, "residuals": [{"text","priority"}]}.`;
  try {
    const res = await resolved.provider.complete({
      system: REVISER_SYSTEM,
      messages: [{ role: "user", content: [{ type: "text", text: user }] }],
      tools: [],
      model: resolved.modelId,
      maxTokens: harness.config.maxTokens,
      signal,
      sessionId: `objrev-${harness.session.id}`,
    });
    return parseDecision(res.text, det.reason);
  } catch {
    return det;
  }
}

export function parseDecision(text: string, fallbackReason = ""): ObjectiveDecision {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return unknownObjective(fallbackReason || "risposta del revisore non strutturata");
  try {
    const raw = JSON.parse(m[0]) as { complete?: unknown; residuals?: unknown };
    const list = Array.isArray(raw.residuals) ? raw.residuals : [];
    const residuals: ResidualSubgoal[] = list
      .map((r) => {
        const o = (r ?? {}) as { text?: unknown; priority?: unknown; requirementId?: unknown };
        const t = String(o.text ?? "").replace(/\s+/g, " ").trim();
        if (!t) return null;
        return {
          text: t,
          priority: normMustPriority(typeof o.priority === "string" ? o.priority : undefined),
          ...(o.requirementId ? { requirementId: String(o.requirementId) } : {}),
        } as ResidualSubgoal;
      })
      .filter((x): x is ResidualSubgoal => x !== null)
      .slice(0, 12);
    if (raw.complete !== true && raw.complete !== false) return unknownObjective(fallbackReason || "verdetto booleano assente");
    const complete = raw.complete === true && residuals.length === 0;
    return {
      complete,
      reopen: !complete,
      residuals: complete ? [] : residuals,
      reason: complete ? (fallbackReason || "revisore: obiettivo completo") : `revisore: ${residuals.length} residuo/i`,
    };
  } catch {
    return unknownObjective(fallbackReason || "JSON del revisore non valido");
  }
}

function unknownObjective(reason: string): ObjectiveDecision {
  return { complete: false, reopen: false, residuals: [], reason, uncertain: true };
}
