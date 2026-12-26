export type RequirementPriority = "must" | "should" | "could";

export interface AcceptanceCriterion {
  readonly id: string;
  readonly text: string;
}

export interface Requirement {
  readonly id: string;
  readonly text: string;
  readonly priority: RequirementPriority;
  readonly criteria: readonly AcceptanceCriterion[];
}

export interface RequirementChecklist {
  readonly goal: string;
  readonly requirements: readonly Requirement[];
}

export function requirementsEnabled(env: NodeJS.ProcessEnv): boolean {
  const v = (env["TALOS_REQUIREMENTS"] ?? "").trim().toLowerCase();
  return !(v === "0" || v === "off" || v === "false" || v === "no");
}

export function requirementsMax(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_REQUIREMENTS_MAX"]);
  return Number.isInteger(n) && n >= 1 ? n : 12;
}

const PRIORITIES: ReadonlySet<RequirementPriority> = new Set(["must", "should", "could"]);

function normalizePriority(v: unknown): RequirementPriority {
  const s = String(v ?? "").trim().toLowerCase();
  return PRIORITIES.has(s as RequirementPriority) ? (s as RequirementPriority) : "must";
}

function normalizeCriteria(raw: unknown, reqId: string): readonly AcceptanceCriterion[] {
  if (!Array.isArray(raw)) return [];
  const out: AcceptanceCriterion[] = [];
  for (const c of raw) {
    const text = String((c as { text?: unknown })?.text ?? (typeof c === "string" ? c : "")).trim();
    if (!text) continue;
    const rawId = String((c as { id?: unknown })?.id ?? "").trim();
    const id = rawId || `${reqId}.${out.length + 1}`;
    out.push({ id, text });
    if (out.length >= 12) break;
  }
  return out;
}

export function normalizeRequirements(raw: unknown, max: number): readonly Requirement[] {
  const requirements: Requirement[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const row = item as { id?: unknown; text?: unknown; priority?: unknown; criteria?: unknown } | null;
    const text = String(row?.text ?? "").trim();
    if (!text) continue;
    const id = String(row?.id ?? "").trim() || `R${requirements.length + 1}`;
    requirements.push({ id, text, priority: normalizePriority(row?.priority), criteria: normalizeCriteria(row?.criteria, id) });
    if (requirements.length >= max) break;
  }
  return requirements;
}

export function parseChecklist(goal: string, text: string, max = 12): RequirementChecklist {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return { goal, requirements: [] };
  try {
    const root = JSON.parse(m[0]) as { requirements?: unknown };
    return { goal, requirements: normalizeRequirements(root.requirements, max) };
  } catch {
    return { goal, requirements: [] };
  }
}

const PRIORITY_TAG: Record<RequirementPriority, string> = {
  must: "MUST",
  should: "SHOULD",
  could: "COULD",
};

export function buildRequirementsBlock(checklist: RequirementChecklist): string {
  const { goal, requirements } = checklist;
  if (requirements.length === 0) return "";
  const defs: string[] = [];
  const rels: string[] = [];
  for (const r of requirements) {
    const crit = r.criteria.map((c) => `${c.id}: ${c.text}`).join(" ; ");
    defs.push(`@${r.id}[${PRIORITY_TAG[r.priority]}]: ${r.text}${crit ? ` -> [ ${crit} ]` : ""}`);
    rels.push(`@R-${r.id}: @${r.id} -> consegna  [ soddisfatto sse tutti i criteri ${r.id}.* sono veri ]`);
  }
  return `[GOBIDGROUP_REQUISITI]
INDICE
1 = goal
2 = requisiti
3 = criteri

DEFINIZIONI
@goal[reale]: "${goal.replace(/"/g, "'").slice(0, 200)}"
${defs.join("\n")}

RELAZIONI
${rels.join("\n")}

OUTPUT: usa questa checklist come riferimento OGGETTIVO; il goal e' completo sse ogni requisito MUST ha tutti i criteri di accettazione verificati.`;
}

export function requirementsSummary(checklist: RequirementChecklist): {
  readonly total: number;
  readonly must: number;
  readonly criteria: number;
} {
  let must = 0;
  let criteria = 0;
  for (const r of checklist.requirements) {
    if (r.priority === "must") must += 1;
    criteria += r.criteria.length;
  }
  return { total: checklist.requirements.length, must, criteria };
}
