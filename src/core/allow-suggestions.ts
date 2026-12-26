import { isReadOnlyShellCall, simpleCommands } from "../tools/read-only-command.js";
import { readCommand } from "./command-bans.js";
import { managedPolicy } from "./managed-policy.js";
import { loadPermissionRules, permissionDecision, personalPermissionRules, savePermissionRules } from "./permission-rules.js";
import { ruleHasSecret } from "./permission-secrets.js";
import { secretFileKind } from "./secrets.js";
import { listSessions } from "./session.js";
import { findSessionActions, type SessionAction } from "./session-actions.js";
import type { ToolCallPart } from "./types.js";
import { isRecord } from "./values.js";

export interface AllowSuggestion { readonly rule: string; readonly uses: number; readonly chats: number }
export interface AllowSuggestionScope { readonly env: NodeJS.ProcessEnv; readonly cwd: string; readonly trusted: boolean; readonly sessionDir: string }

const MIN_USES = 3, MAX_SUGGESTIONS = 20, MAX_COMMAND = 200, MAX_CHATS = 50, MAX_CHAT_ACTIONS = 200;
const OUTSIDE_PROJECT = /(?:^|=)[/~]|(?:^|[/=])\.\.(?:\/|$)/;
const NONE = { allow: [], ask: [], deny: [] };

function ruleFor(input: Readonly<Record<string, unknown>>, env: NodeJS.ProcessEnv): string | undefined {
  if (!isReadOnlyShellCall(input)) return undefined;
  const command = String(input["command"]), parsed = simpleCommands(command), words = parsed?.[0] ?? [];
  if (parsed?.length !== 1 || words.some(word => !/^[^\s*?]+$/.test(word) || OUTSIDE_PROJECT.test(word) || secretFileKind(word) !== null)) return undefined;
  const text = readCommand(command).text, rule = `Bash(${text})`;
  return text === words.join(" ") && text.length <= MAX_COMMAND && !ruleHasSecret(rule, env) ? rule : undefined;
}

const callOf = (input: Readonly<Record<string, unknown>>): ToolCallPart => ({ type: "tool_call", id: "suggestion", name: "bash", input: { ...input } });

export function suggestedAllowRules(actions: readonly Pick<SessionAction, "session" | "tool" | "input" | "isError" | "pending">[], scope: Pick<AllowSuggestionScope, "env" | "cwd">,
  decide: (call: ToolCallPart) => string): readonly AllowSuggestion[] {
  const found = new Map<string, { readonly uses: number; readonly chats: ReadonlySet<string> }>();
  for (const { session, tool, input, isError, pending } of actions) {
    if (tool !== "bash" || isError || pending || !isRecord(input)) continue;
    const rule = ruleFor(input, scope.env), call = callOf(input);
    if (!rule || decide(call) !== "none" || permissionDecision({ ...NONE, allow: [rule] }, call, scope.cwd, scope.env) !== "allow") continue;
    const seen = found.get(rule);
    found.set(rule, { uses: (seen?.uses ?? 0) + 1, chats: new Set([...seen?.chats ?? [], session]) });
  }
  return [...found].filter(([, seen]) => seen.uses >= MIN_USES).map(([rule, { uses, chats }]) => ({ rule, uses, chats: chats.size }))
    .sort((a, b) => b.uses - a.uses || a.rule.localeCompare(b.rule)).slice(0, MAX_SUGGESTIONS);
}

function recentActions(sessionDir: string): readonly SessionAction[] {
  const chats = listSessions(sessionDir, { includeArchived: true }).slice(0, MAX_CHATS);
  return chats.flatMap(({ id }) => findSessionActions(sessionDir, { tool: "bash", session: id, limit: MAX_CHAT_ACTIONS }).actions.filter(action => action.session === id));
}

export function allowSuggestions({ env, cwd, trusted, sessionDir }: AllowSuggestionScope): readonly AllowSuggestion[] {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1" || managedPolicy(env).managedRulesOnly) return [];
  const rules = loadPermissionRules(env, cwd, trusted);
  return suggestedAllowRules(recentActions(sessionDir), { env, cwd }, call => permissionDecision(rules, call, cwd, env));
}

export function acceptAllowSuggestion(env: NodeJS.ProcessEnv, rule: string): void {
  const rules = personalPermissionRules(env);
  if (!rules.allow.includes(rule)) savePermissionRules(env, { ...rules, allow: [...rules.allow, rule] });
}
