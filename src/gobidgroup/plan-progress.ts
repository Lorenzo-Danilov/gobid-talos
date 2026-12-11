import { parseTaskTokens, type CastlePlan, type PlanTask } from "./plan-store.js";

export function isCastleDone(castle: CastlePlan): boolean {
  return castle.tasks.length > 0 && castle.tasks.every((task) => task.status === "completed");
}

export function freshGroupSlug(title: string, taken: readonly string[]): string {
  const base = title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "lista";
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}-${index}`)) index++;
  return `${base}-${index}`;
}

export function taskTitles(input: unknown, available = 16): readonly string[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error("tasks deve contenere almeno una attivita");
  if (input.some((title) => typeof title !== "string" || !parseTaskTokens(title).title)) {
    throw new Error("ogni task deve essere una stringa con un titolo non vuoto");
  }
  if (input.length > available) {
    throw new Error(`troppe attivita: ${input.length} richieste, ${available} disponibili (max 16 per gruppo). Usa un altro gruppo`);
  }
  return input.map((title: string) => title.trim());
}

export function sameCastlePlan(
  castle: CastlePlan,
  title: string,
  tasks: readonly string[],
  after?: string,
): boolean {
  if (castle.title !== (title.trim() || castle.slug) || (castle.after ?? "") !== (after?.trim() ?? "")) return false;
  return castle.tasks.length === tasks.length && tasks.every((raw, index) => {
    const meta = parseTaskTokens(raw);
    const task = castle.tasks[index]!;
    return task.title === meta.title && task.weight === meta.weight && Boolean(task.compact) === meta.compact
      && meta.skills.every((skill) => task.skills?.includes(skill))
      && JSON.stringify(task.files ?? []) === JSON.stringify(meta.files);
  });
}

export interface PlanBlocker {
  readonly castle: string;
  readonly reason: "missing" | "incomplete" | "cycle";
}

export function planBlockers(castles: readonly CastlePlan[], slug: string): readonly PlanBlocker[] {
  const bySlug = new Map(castles.map((castle) => [castle.slug, castle]));
  const seen = new Set([slug]);
  const blockers: PlanBlocker[] = [];
  let next = bySlug.get(slug)?.after;
  while (next) {
    if (seen.has(next)) {
      blockers.push({ castle: next, reason: "cycle" });
      break;
    }
    seen.add(next);
    const dependency = bySlug.get(next);
    if (!dependency) {
      blockers.push({ castle: next, reason: "missing" });
      break;
    }
    if (!dependency.tasks.length || dependency.tasks.some((task) => task.status !== "completed")) {
      blockers.push({ castle: next, reason: "incomplete" });
    }
    next = dependency.after;
  }
  return blockers;
}

export function isConcreteTaskEvidence(value: string): boolean {
  const text = value.trim();
  if (text.length < 12) return false;
  if (/^tool=(?:write_file|edit_file|bash|bash_output); target=.+; result=.+/.test(text)) return true;
  return /(?:[A-Za-z]:[\\/]|(?:^|\s)[./]?[\w@-]+[\\/][\w./\\-]+|\.(?:ts|tsx|js|jsx|json|md|css|html|py|rs|go|java|cs|yml|yaml)\b|\b(?:test|tests|bun|npm|pnpm|pytest|cargo|build|lint|typecheck|comando|command|output|exit\s*code|pass|passed|verde|ok)\b)/i.test(text);
}

export function hasTaskEvidence(task: PlanTask): boolean {
  return (task.status === "running" || task.status === "completed")
    && Boolean(task.evidence?.some(isConcreteTaskEvidence));
}

export function nextPlanTask(castle: CastlePlan): PlanTask | undefined {
  return castle.tasks.find((task) => task.status === "running")
    ?? castle.tasks.find((task) => task.status === "failed")
    ?? castle.tasks.find((task) => task.status === "pending");
}
