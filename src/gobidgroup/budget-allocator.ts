export type ContextZone =
  | "system"
  | "mission"
  | "vision"
  | "memory"
  | "evidence"
  | "recall"
  | "tool"
  | "user"
  | "tail";

export interface BudgetPolicy {
  readonly system: number;
  readonly mission: number;
  readonly vision: number;
  readonly memory: number;
  readonly evidence: number;
  readonly recall: number;
  readonly tool: number;
  readonly tail: number;
}

export const DEFAULT_POLICY: BudgetPolicy = {
  system: 0.08,
  mission: 0.07,
  vision: 0.12,
  memory: 0.15,
  evidence: 0.3,
  recall: 0.12,
  tool: 0.13,
  tail: 0.03,
};

export type BudgetAllocation = Readonly<Record<ContextZone, number>>;

export interface AllocateInput {
  readonly totalTokens: number;
  readonly policy?: BudgetPolicy;
  readonly userTokens?: number;
}

export function allocateBudget(input: AllocateInput): BudgetAllocation {
  const policy = input.policy ?? DEFAULT_POLICY;
  const nonNegative = (value: number): number => Number.isFinite(value) ? Math.max(0, value) : 0;
  const total = Math.floor(nonNegative(input.totalTokens));
  const userTokens = Math.floor(nonNegative(input.userTokens ?? 0));
  const remaining = Math.max(0, total - userTokens);

  const sumPct =
    Object.values(policy).reduce((sum, value) => sum + nonNegative(value), 0);
  const norm = sumPct > 0 ? sumPct : 1;

  const share = (pct: number): number => Math.floor((remaining * nonNegative(pct)) / norm);

  return {
    system: share(policy.system),
    mission: share(policy.mission),
    vision: share(policy.vision),
    memory: share(policy.memory),
    evidence: share(policy.evidence),
    recall: share(policy.recall),
    tool: share(policy.tool),
    tail: share(policy.tail),
    user: userTokens,
  };
}

export function estimateTokens(text: string): number {
  return Math.max(0, Math.ceil(text.length / 4));
}

export function clampToBudget(text: string, maxTokens: number): string {
  const maxChars = Math.max(0, maxTokens) * 4;
  if (text.length <= maxChars) return text;
  if (maxChars <= 0) return "";
  const marker = " …[troncato-budget]";
  if (maxChars <= marker.length) return text.slice(0, maxChars);
  return text.slice(0, maxChars - marker.length).trimEnd() + marker;
}

export interface BudgetItem<T> {
  readonly ref: T;
  readonly tokens: number;
  readonly priority?: number;
}

export function packToBudget<T>(
  items: readonly BudgetItem<T>[],
  maxTokens: number,
): { readonly included: readonly T[]; readonly excluded: readonly T[]; readonly usedTokens: number } {
  const sorted = [...items].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  const included: T[] = [];
  const excluded: T[] = [];
  let used = 0;
  for (const item of sorted) {
    if (used + item.tokens <= maxTokens) {
      included.push(item.ref);
      used += item.tokens;
    } else {
      excluded.push(item.ref);
    }
  }
  return { included, excluded, usedTokens: used };
}
