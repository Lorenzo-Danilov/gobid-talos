import type { PermissionRules } from "./permission-rules.js";
import { sessionPermissionRules, setSessionPermissionRules } from "./permission-rules.js";
import { containsSecret, environmentSecretValues, looksSecretValue, redactText } from "./secrets.js";

const KINDS = ["allow", "ask", "deny"] as const;
const NONE: PermissionRules = { allow: [], ask: [], deny: [] };
const VALUE = "[\"']?([^\\s\"'*)$<{]{8,})";
const ASSIGNMENTS: readonly RegExp[] = [
  new RegExp("(?:token|secret|passw(?:or)?d|api_?key)\\w*=" + VALUE, "gi"),
  new RegExp("--?(?:token|secret|password|api-?key)[ =]" + VALUE, "gi"),
  /:\/\/[^/\s:@]*:([^/\s@$*]{6,})@/g,
];

export interface SplitRules { readonly saved: PermissionRules; readonly sessionOnly: PermissionRules }

export function ruleHasSecret(rule: string, env: NodeJS.ProcessEnv): boolean {
  return containsSecret(rule) || environmentSecretValues(env).some(value => rule.includes(value))
    || ASSIGNMENTS.some(pattern => [...rule.matchAll(pattern)].some(match => looksSecretValue(match[1]!)));
}

export function splitSecretRules(rules: PermissionRules, env: NodeJS.ProcessEnv): SplitRules {
  const pick = (secret: boolean): PermissionRules => ({ ...NONE, ...Object.fromEntries(KINDS.map(kind => [kind, rules[kind].filter(rule => ruleHasSecret(rule, env) === secret)])) });
  return { saved: pick(false), sessionOnly: pick(true) };
}

export const countRules = (rules: PermissionRules): number => KINDS.reduce((total, kind) => total + rules[kind].length, 0);

export function maskRules(rules: PermissionRules, env: NodeJS.ProcessEnv): PermissionRules {
  const values = environmentSecretValues(env);
  return { ...NONE, ...Object.fromEntries(KINDS.map(kind => [kind, rules[kind].map(rule => {
    if (!ruleHasSecret(rule, env)) return rule;
    const covered = redactText(rule, values);
    return covered === rule ? rule.replace(/\(.*$/s, () => "(<segreto>)") : covered;
  })])) };
}

export function addSessionRules(session: object, rules: PermissionRules): void {
  if (!countRules(rules)) return;
  const current = sessionPermissionRules(session);
  setSessionPermissionRules(session, { ...NONE, ...Object.fromEntries(KINDS.map(kind => [kind, [...new Set([...current[kind], ...rules[kind]])]])) });
}

export function secretRulesNotice(rules: PermissionRules, env: NodeJS.ProcessEnv, session: object | undefined): string {
  const count = countRules(rules);
  if (!count) return "";
  const list = JSON.stringify(maskRules(rules, env));
  return session
    ? `${count} regole contengono un segreto: valgono solo in questa sessione e non vengono salvate su disco. ${list}`
    : `${count} regole contengono un segreto e qui non c'e' una sessione attiva: non vengono salvate ne' applicate. ${list}`;
}
