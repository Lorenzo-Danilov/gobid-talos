import { currentToolName } from "./former-names.js";
import { protectedFile } from "./protected-files.js";
import { mkdirSync, statSync } from "node:fs";
import { automationFlowName } from "./automation-flows.js";
import { permissionGlob } from "./permission-glob.js";
export { permissionGlob } from "./permission-glob.js";
import { ManagedPolicyError, managedAllowFiles, managedFlowPermissions, managedPolicy, managedPolicyFiles } from "./managed-policy.js";
import { commandBanned, readCommand } from "./command-bans.js";
import { shipDecision, shipGuard } from "./ship-guard.js";
import { readPass } from "./read-pass.js";
import { callPathBanned, commandTouchesBannedPath, pathRuleCovers } from "./file-bans.js";
import { quoteForShell } from "./text.js";
import { dirname, join } from "node:path";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { talosConfigDir } from "./env-paths.js";
import type { ToolCallPart } from "./types.js";
import { registryPolicy, registryRules } from "./registry-policy.js";
import { inputParameterMatch, mcpRuleMatch, type RuleMatch } from "./mcp-rule-params.js";

export interface PermissionRules { readonly allow: readonly string[]; readonly ask: readonly string[]; readonly deny: readonly string[] }
const sessionRules = new WeakMap<object, PermissionRules>();
export function sessionPermissionRules(session: object): PermissionRules { return sessionRules.get(session) ?? { allow: [], ask: [], deny: [] }; }
export function setSessionPermissionRules(session: object, rules: PermissionRules): void {
  const normalized = normalizePermissionRules(rules);
  sessionRules.set(session, Object.freeze({ allow: Object.freeze([...normalized.allow]), ask: Object.freeze([...normalized.ask]), deny: Object.freeze([...normalized.deny]) }));
}
export type RuleDecision = "allow" | "ask" | "deny" | "none";
const aliases: Readonly<Record<string, string>> = { Bash: "bash", Read: "read_file", Write: "write_file", Edit: "edit_file", Grep: "grep", Glob: "glob", Agent: "agent", WebFetch: "web_fetch", WebSearch: "web_search", Skill: "skill_invoke", Monitor: "monitor" };
const parseRule = (rule: string) => /^([A-Za-z_*][\w*:.-]*)(?:\(([^\r\n]*)\))?$/.exec(rule);
export function ruleParts(rule: string): { readonly tool: string; readonly pattern?: string } | undefined {
  const match = parseRule(rule);
  return match ? { tool: aliases[match[1]!] ?? currentToolName(match[1]!), ...(match[2] !== undefined ? { pattern: match[2] } : {}) } : undefined;
}

export function normalizePermissionRules(value: unknown): PermissionRules {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Regole dei permessi non valide");
  const raw = value as Record<string, unknown>, result = { allow: [] as string[], ask: [] as string[], deny: [] as string[] };
  for (const kind of ["allow", "ask", "deny"] as const) {
    if (raw[kind] === undefined) continue;
    if (!Array.isArray(raw[kind]) || raw[kind].length > 256) throw new Error("Troppe regole dei permessi");
    result[kind] = raw[kind].map((item: unknown) => {
      if (typeof item !== "string" || item.length > 1000 || !parseRule(item)) throw new Error("Regola dei permessi non valida");
      const name = parseRule(item)![1]!;
      if (kind === "allow" && name.includes("*") && !/^mcp__[\w.-]+__[^\r\n]+$/.test(name)) throw new Error("Allow wildcard deve specificare un server MCP esatto");
      return item;
    });
  }
  return result;
}
const ruleFileCache = new Map<string, { readonly key: string; readonly rules: PermissionRules }>();
function cachedRuleFile(file: string): PermissionRules | undefined {
  let st: import("node:fs").BigIntStats;
  try { st = statSync(file, { bigint: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") { ruleFileCache.delete(file); return undefined; } throw error; }
  const key = `${st.mtimeNs}:${st.ctimeNs}:${st.size}:${st.ino}`, hit = ruleFileCache.get(file);
  if (hit?.key === key) return hit.rules;
  const raw = readConfigObject(file), rules = normalizePermissionRules(raw["permissions"] ?? raw);
  ruleFileCache.set(file, { key, rules });
  return rules;
}
export function flowPermissionRules(env: NodeJS.ProcessEnv): readonly { readonly source: string; readonly rules: PermissionRules }[] {
  return managedFlowPermissions(env).map(({ source, permissions }) => {
    try { return { source, rules: normalizePermissionRules(permissions) }; }
    catch (error) { throw new ManagedPolicyError(`Regole aziendali non valide in ${source}: controlla automationFlows.${automationFlowName(env)}.permissions (${(error as Error).message})`); }
  });
}
export function loadPermissionRules(env: NodeJS.ProcessEnv, cwd: string, trusted = false, session?: object): PermissionRules {
  return readPass(() => readPermissionRules(env, cwd, trusted, session));
}
function readPermissionRules(env: NodeJS.ProcessEnv, cwd: string, trusted: boolean, session?: object): PermissionRules {
  const files = [...(env["TALOS_NO_GLOBAL_CONFIG"] !== "1" ? [join(talosConfigDir(env), "permissions.json")] : []), ...(trusted ? [join(cwd, ".talos/permissions.json"), join(cwd, ".talos/permissions.local.json")] : []), ...managedPolicyFiles(env)];
  const sets = files.flatMap(file => { const rules = cachedRuleFile(file); return rules ? [rules] : []; });
  const registry = registryRules(env, normalizePermissionRules);
  if (registry) sets.push(registry);
  const flow = flowPermissionRules(env);
  sets.push(...flow.map(({ rules }) => rules));
  if (session) sets.push(sessionPermissionRules(session));
  const managedOnly = managedPolicy(env).managedRulesOnly, companySources = managedOnly ? [...managedAllowFiles(env), registryPolicy(env)?.source] : [];
  return { allow: managedOnly ? [...managedAllowFiles(env).flatMap(file => cachedRuleFile(file)?.allow ?? []), ...(registry?.allow ?? []), ...flow.flatMap(({ source, rules }) => companySources.includes(source) ? rules.allow : [])] : sets.flatMap(set => set.allow), ask: sets.flatMap(set => set.ask), deny: sets.flatMap(set => set.deny) };
}
export function schemaReference(current: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> { return typeof current["$schema"] === "string" ? { $schema: current["$schema"] } : {}; }
export function savePermissionRules(env: NodeJS.ProcessEnv, rules: PermissionRules): void { const file = join(talosConfigDir(env), "permissions.json"); mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); updateConfigObject(file, current => ({ ...schemaReference(current), ...normalizePermissionRules(rules) })); }
export function personalPermissionRules(env: NodeJS.ProcessEnv): PermissionRules {
  return normalizePermissionRules(readConfigObject(join(talosConfigDir(env), "permissions.json")));
}
const runsCommand = (call: ToolCallPart): boolean => ["bash", "process_run", "process_spawn"].includes(call.name) || call.name === "monitor" && Boolean(call.input["command"]);
function commandText(call: ToolCallPart): string {
  return ["process_run", "process_spawn"].includes(call.name) && Array.isArray(call.input["argv"]) ? call.input["argv"].map(arg => quoteForShell(String(arg))).join(" ") : String(call.input["command"] ?? "");
}
function siteMatches(pattern: string, url: unknown): boolean {
  try { return permissionGlob(pattern.toLowerCase(), new URL(String(url)).hostname.replace(/\.$/, "")); } catch { return false; }
}
export function readBanned(decide: ((call: ToolCallPart) => RuleDecision) | undefined, path: string): boolean {
  return decide?.({ type: "tool_call", id: "read-ban", name: "read_file", input: { path } }) === "deny";
}
export interface RuleScope {
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly trusted?: boolean;
  readonly session?: object;
}
export function ruleDecision({ env, cwd, trusted, session }: RuleScope, call: ToolCallPart): RuleDecision {
  const rule = permissionDecision(loadPermissionRules(env, cwd, trusted, session), call, cwd, env);
  if (rule === "deny" || !shipGuard.active()) return rule;
  const shipping = shipDecision(call, runsCommand(call) ? commandText(call) : undefined);
  return shipping === "none" ? rule : shipping;
}
export function permissionDecision(rules: PermissionRules, call: ToolCallPart, cwd: string, env: NodeJS.ProcessEnv): RuleDecision {
  const bannedElsewhere = (name: string, pattern: string, toolName: string, kind: "ask" | "deny"): boolean => {
    if (name === "web_fetch" && toolName === "browser_open" && pattern.startsWith("domain:")) return siteMatches(pattern.slice(7), call.input["url"]);
    if (toolName === "bash") return ["read_file", "write_file", "edit_file"].includes(name) && commandTouchesBannedPath(name, pattern, commandText(call), cwd, env, kind);
    return pathRuleCovers(name, toolName, kind) && callPathBanned(pattern, toolName, call.input["path"], cwd, env, kind);
  };
  const matches = (rule: string, kind: "allow" | "ask" | "deny"): RuleMatch => {
    const match = parseRule(rule)!; const name = aliases[match[1]!] ?? currentToolName(match[1]!);
    const toolName = call.name === "file_stat" ? "read_file" : runsCommand(call) ? "bash" : currentToolName(call.name);
    const pattern = match[2];
    const wholeServer = pattern === undefined && /^mcp__(?!.*__)[^*?]+$/.test(name) && toolName.startsWith(name + "__");
    if (!wholeServer && !permissionGlob(name, toolName)) return pattern !== undefined && kind !== "allow" && bannedElsewhere(name, pattern, toolName, kind);
    if (pattern === undefined) return true;
    if (toolName.startsWith("mcp__")) return mcpRuleMatch(pattern, call.input, kind);
    if (toolName === "command_run") return permissionGlob(pattern, String(call.input["command"] ?? ""));
    if (toolName === "bash") {
      if (kind !== "allow") return commandBanned(pattern, commandText(call), call.input["shell"]);
      const command = readCommand(commandText(call)), normalized = pattern.replace(/:\*$/, " *");
      return !command.opaque && !command.altered && (normalized.endsWith(" *") && command.text === normalized.slice(0, -2) || permissionGlob(normalized, command.text));
    }
    if (toolName === "web_fetch" && pattern.startsWith("domain:")) return siteMatches(pattern.slice(7), call.input["url"]);
    if (toolName === "write_file" || pathRuleCovers("read_file", toolName, "deny")) return callPathBanned(pattern, toolName, call.input["path"], cwd, env, kind);
    return permissionGlob(pattern, String(call.input["subagent_type"] ?? call.input["name"] ?? "")) || kind !== "allow" && inputParameterMatch(pattern, call.input);
  };
  let unsure = false;
  for (const kind of ["deny", "ask", "allow"] as const) {
    const guarded = kind === "allow" && ["write_file", "edit_file"].includes(call.name) ? protectedFile(String(call.input["path"] ?? ""), cwd) : undefined;
    const results = rules[kind].filter(rule => !guarded || rule.toLowerCase().includes(guarded)).map(rule => matches(rule, kind));
    if (results.includes(true)) return kind;
    unsure ||= results.includes("unsure");
    if (kind === "ask" && unsure) return "ask";
  }
  return "none";
}
