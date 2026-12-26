import { readCommand } from "./command-bans.js";
import { managedPolicy } from "./managed-policy.js";
import { permissionGlob } from "./permission-glob.js";
import { loadPermissionRules, personalPermissionRules, ruleParts, type PermissionRules } from "./permission-rules.js";
import type { Translator } from "./translator.js";

type Kind = keyof PermissionRules;
export interface UnreachableRule {
  readonly rule: string;
  readonly kind: Kind;
  readonly reason: "covered" | "company" | "shell";
  readonly by?: { readonly rule: string; readonly kind: Kind };
}

const STRONGER: Readonly<Record<Kind, readonly Kind[]>> = { deny: [], ask: ["deny"], allow: ["deny", "ask"] };
const commandPattern = (pattern: string): string => pattern.replace(/:\*$/, " *");

function covers(stronger: string, weaker: string): boolean {
  const wide = ruleParts(stronger), narrow = ruleParts(weaker);
  if (!wide || !narrow || !permissionGlob(wide.tool, narrow.tool)) return false;
  if (wide.pattern === undefined) return true;
  if (narrow.pattern === undefined || wide.tool !== narrow.tool) return false;
  if (wide.pattern === narrow.pattern) return true;
  if (wide.tool !== "bash" || wide.pattern.includes("?")) return false;
  const outer = commandPattern(wide.pattern), inner = commandPattern(narrow.pattern);
  return permissionGlob(outer, inner) || outer.endsWith(" *") && inner === outer.slice(0, -2);
}

const neverRuns = (rule: string): boolean => {
  const parts = ruleParts(rule);
  return parts?.tool === "bash" && parts.pattern !== undefined && readCommand(parts.pattern).opaque;
};

export function unreachableRules(rules: PermissionRules, ignoredByCompany: readonly string[] = []): readonly UnreachableRule[] {
  const weaker = (["ask", "allow"] as const).flatMap(kind => [...new Set(rules[kind])].flatMap((rule): UnreachableRule[] => {
    const by = STRONGER[kind].flatMap(strong => rules[strong].filter(other => covers(other, rule)).map(other => ({ rule: other, kind: strong })))[0];
    if (by) return [{ rule, kind, reason: "covered", by }];
    return kind === "allow" && neverRuns(rule) ? [{ rule, kind, reason: "shell" }] : [];
  }));
  return [...ignoredByCompany.map((rule): UnreachableRule => ({ rule, kind: "allow", reason: "company" })), ...weaker];
}

export function currentUnreachableRules(env: NodeJS.ProcessEnv, cwd: string, trusted: boolean, session?: object): readonly UnreachableRule[] {
  try {
    const rules = loadPermissionRules(env, cwd, trusted, session);
    const personal = env["TALOS_NO_GLOBAL_CONFIG"] !== "1" && managedPolicy(env).managedRulesOnly ? personalPermissionRules(env).allow : [];
    return unreachableRules(rules, personal.filter(rule => !rules.allow.includes(rule)));
  } catch { return []; }
}

export function unreachableRuleText({ rule, reason, by }: UnreachableRule, tr: Translator): string {
  if (reason === "company") return tr("{rule} non vale: contano solo i permessi decisi dall'azienda", "{rule} does not apply: only permissions set by the company count", { rule });
  if (reason === "shell") return tr("{rule} non vale mai: i comandi con ; | & > $ o che ne avviano altri chiedono sempre conferma", "{rule} never applies: commands with ; | & > $ or that start other commands always ask", { rule });
  return by!.kind === "deny" ? tr("{rule} non vale mai: vince il divieto {other}", "{rule} never applies: the ban {other} wins", { rule, other: by!.rule })
    : tr("{rule} non vale mai: vince la conferma richiesta da {other}", "{rule} never applies: the confirmation required by {other} wins", { rule, other: by!.rule });
}
