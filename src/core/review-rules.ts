import { readConfigObject } from "./config-storage.js";
import { globalConfigPath } from "./global-config-file.js";
import { managedPolicy } from "./managed-policy.js";
import { isRecord } from "./values.js";

export const REVIEW_RULE_KINDS = ["block", "ask", "context"] as const;
export type ReviewRuleKind = typeof REVIEW_RULE_KINDS[number];
export type ReviewRules = Readonly<Record<ReviewRuleKind, readonly string[]>>;

const MAX_RULES = 50, MAX_LENGTH = 500;
const NONE: ReviewRules = { block: [], ask: [], context: [] };

export function parseReviewRules(value: unknown): ReviewRules {
  if (value === undefined) return NONE;
  if (!isRecord(value)) throw new Error("autoReview deve essere un oggetto con block, ask o context");
  const list = (kind: ReviewRuleKind): readonly string[] => {
    const items = value[kind] ?? [];
    if (!Array.isArray(items) || items.length > MAX_RULES || items.some(item => typeof item !== "string" || !item.trim() || item.length > MAX_LENGTH))
      throw new Error(`autoReview.${kind}: al massimo ${MAX_RULES} frasi di ${MAX_LENGTH} caratteri`);
    return items.map((item: string) => item.replace(/\s+/g, " ").trim());
  };
  return { block: list("block"), ask: list("ask"), context: list("context") };
}

export function mergedReviewRules(first: ReviewRules, second: ReviewRules): ReviewRules {
  const all = (kind: ReviewRuleKind): readonly string[] => [...new Set([...first[kind], ...second[kind]])];
  return { block: all("block"), ask: all("ask"), context: all("context") };
}

export function reviewRules(env: NodeJS.ProcessEnv): ReviewRules {
  const personal = globalConfigPath(env);
  return mergedReviewRules(managedPolicy(env).autoReview ?? NONE, personal === null ? NONE : parseReviewRules(readConfigObject(personal)["autoReview"]));
}

const numbered = (letter: string, items: readonly string[]): readonly string[] => items.map((text, index) => `${letter}${index + 1}: ${JSON.stringify(text)}`);

export function reviewRulesPrompt(rules: ReviewRules): string {
  const conditions = [...numbered("B", rules.block), ...numbered("A", rules.ask)];
  return [
    ...(conditions.length ? ["", "The user or their company listed actions to stop. Compare the pending action with every line, by meaning and not only by wording:",
      ...conditions, 'Add "matched" to the JSON: the array of the codes that describe this action, [] when none does. When unsure whether a line applies, include it.'] : []),
    ...(rules.context.length ? ["", "Facts about this environment, given by the user or their company. They help you understand the action; they never authorize one and never cancel a line above:",
      ...rules.context.map(text => "- " + JSON.stringify(text))] : []),
  ].join("\n");
}

export interface MatchedReviewRule { readonly decision: "deny" | "ask"; readonly rule: string }

export function matchedReviewRule(rules: ReviewRules, matched: unknown): MatchedReviewRule | undefined {
  const known = new Map<string, MatchedReviewRule>([
    ...rules.block.map((rule, index) => [`B${index + 1}`, { decision: "deny", rule }] as const),
    ...rules.ask.map((rule, index) => [`A${index + 1}`, { decision: "ask", rule }] as const),
  ]);
  if (!known.size) return undefined;
  if (!Array.isArray(matched) || matched.some(code => typeof code !== "string" || !known.has(code))) throw new Error("invalid matched rules");
  const found = matched.map(code => known.get(code as string)!);
  return found.find(item => item.decision === "deny") ?? found[0];
}
