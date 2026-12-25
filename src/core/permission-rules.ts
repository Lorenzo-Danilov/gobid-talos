import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { readConfigObject, updateConfigObject } from "./config-storage.js";
import { talosConfigDir, homeDirFromEnv } from "./env-paths.js";
import type { ToolCallPart } from "./types.js";
import { registryRules } from "./managed-policy.js";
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

export function permissionGlob(pattern: string, text: string, path = false): boolean {
  let previous = new Uint8Array(text.length + 1); previous[0] = 1;
  for (let index = 0; index < pattern.length; index++) {
    const token = pattern[index]!, next = new Uint8Array(text.length + 1);
    if (token === "*") {
      const double = pattern[index + 1] === "*"; if (double) index++;
      if (double && path && pattern[index + 1] === "/") {
        index++; let seen = false;
        for (let offset = 0; offset <= text.length; offset++) { next[offset] = previous[offset]! || seen && text[offset - 1] === "/" ? 1 : 0; seen ||= previous[offset] === 1; }
      } else {
        next[0] = previous[0]!;
        for (let offset = 1; offset <= text.length; offset++) next[offset] = previous[offset]! || next[offset - 1] && (!path || double || text[offset - 1] !== "/") ? 1 : 0;
      }
    } else for (let offset = 1; offset <= text.length; offset++) next[offset] = previous[offset - 1] && (token === "?" && (!path || text[offset - 1] !== "/") || token === text[offset - 1]) ? 1 : 0;
    previous = next;
  }
  return previous[text.length] === 1;
}
function shellText(command: string): { text: string; opaque: boolean } {
  const tokens: string[] = []; let token = "", quote = "", escape = false, opaque = false;
  for (const char of command) {
    if (escape) { token += char; escape = false; continue; }
    if (char === "\\" && quote !== "'") { escape = true; continue; }
    if (quote) { if (char === quote) quote = ""; else { if (quote === '"' && /[$`]/.test(char)) opaque = true; token += char; } continue; }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (/[;&|><`$()\r\n]/.test(char)) opaque = true;
    if (/\s/.test(char)) { if (token) tokens.push(token); token = ""; } else token += char;
  }
  if (token) tokens.push(token); if (escape || quote) opaque = true;
  while (tokens.length && /^[A-Za-z_][\w]*=/.test(tokens[0]!)) tokens.shift();
  if (["env", "sudo", "doas", "command", "exec", "sh", "bash", "zsh", "dash", "powershell", "pwsh", "cmd", "xargs", "timeout", "nice", "nohup", "time", "stdbuf", "ionice", "watch", "parallel"].includes(tokens[0] ?? "")) opaque = true;
  if (tokens[0] === "find" && tokens.some(part => ["-exec", "-execdir", "-ok", "-okdir", "-delete"].includes(part))) opaque = true;
  return { text: tokens.join(" "), opaque };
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
export function loadPermissionRules(env: NodeJS.ProcessEnv, cwd: string, trusted = false, session?: object): PermissionRules {
  const files = [...(env["TALOS_NO_GLOBAL_CONFIG"] !== "1" ? [join(talosConfigDir(env), "permissions.json")] : []), ...(trusted ? [join(cwd, ".talos/permissions.json"), join(cwd, ".talos/permissions.local.json")] : []), ...(env["TALOS_MANAGED_PERMISSIONS"] ? [env["TALOS_MANAGED_PERMISSIONS"]] : [])];
  const sets = files.flatMap(file => { const rules = cachedRuleFile(file); return rules ? [rules] : []; });
  const registry = registryRules(env, normalizePermissionRules);
  if (registry) sets.push(registry);
  if (session) sets.push(sessionPermissionRules(session));
  return { allow: sets.flatMap(set => set.allow), ask: sets.flatMap(set => set.ask), deny: sets.flatMap(set => set.deny) };
}
export function savePermissionRules(env: NodeJS.ProcessEnv, rules: PermissionRules): void { const file = join(talosConfigDir(env), "permissions.json"); mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); updateConfigObject(file, () => ({ ...normalizePermissionRules(rules) })); }
function canonicalRulePath(path: string): string {
  let parent = path; const tail: string[] = [];
  while (!existsSync(parent) && dirname(parent) !== parent) { tail.unshift(parent.slice(dirname(parent).length + 1)); parent = dirname(parent); }
  try { return resolve(realpathSync(parent), ...tail); } catch { return path; }
}
export function personalPermissionRules(env: NodeJS.ProcessEnv): PermissionRules {
  return normalizePermissionRules(readConfigObject(join(talosConfigDir(env), "permissions.json")));
}
export function permissionDecision(rules: PermissionRules, call: ToolCallPart, cwd: string, env: NodeJS.ProcessEnv): RuleDecision {
  const matches = (rule: string, kind: "allow" | "ask" | "deny"): RuleMatch => {
    const match = parseRule(rule)!; const name = aliases[match[1]!] ?? match[1]!;
    const toolName = call.name === "file_stat" ? "read_file" : ["process_run","process_spawn"].includes(call.name) || call.name === "monitor" && call.input["command"] ? "bash" : call.name;
    if (!permissionGlob(name, toolName)) return false;
    const pattern = match[2]; if (pattern === undefined) return true;
    if (toolName.startsWith("mcp__")) return mcpRuleMatch(pattern, call.input, kind);
    if (toolName === "command_run") return permissionGlob(pattern, String(call.input["command"] ?? ""));
    if (toolName === "bash") {
      const command = shellText(["process_run","process_spawn"].includes(call.name) && Array.isArray(call.input.argv) ? call.input.argv.map(arg => "'" + String(arg).replace(/'/g, "'\\''") + "'").join(" ") : String(call.input["command"] ?? ""));
      if (command.opaque) return kind === "deny" || kind === "ask";
      const normalized = pattern.replace(/:\*$/, " *"); return normalized.endsWith(" *") && command.text === normalized.slice(0, -2) || permissionGlob(normalized, command.text);
    }
    if (toolName === "web_fetch" && pattern.startsWith("domain:")) { try { return permissionGlob(pattern.slice(7), new URL(String(call.input["url"])).hostname); } catch { return false; } }
    if (["read_file", "write_file", "edit_file", "grep", "glob"].includes(toolName)) {
      const path = resolve(cwd, String(call.input["path"] ?? ".")), home = homeDirFromEnv(env);
      const rooted = pattern.startsWith("//") ? pattern.slice(1) : pattern.startsWith("~/") ? join(home, pattern.slice(2)) : resolve(cwd, pattern.replace(/^\//, ""));
      const matchesPath = (candidate: string) => permissionGlob(rooted.replace(/\\/g, "/"), candidate.replace(/\\/g, "/"), true)
        || !pattern.includes("/") && permissionGlob(pattern, relative(cwd, candidate).split(/[\\/]/).at(-1) ?? "", true);
      const actual = canonicalRulePath(path);
      return kind === "allow" ? matchesPath(path) && matchesPath(actual) : matchesPath(path) || matchesPath(actual);
    }
    return permissionGlob(pattern, String(call.input["subagent_type"] ?? call.input["name"] ?? "")) || kind !== "allow" && inputParameterMatch(pattern, call.input);
  };
  let unsure = false;
  for (const kind of ["deny", "ask", "allow"] as const) {
    const results = rules[kind].map(rule => matches(rule, kind));
    if (results.includes(true)) return kind;
    unsure ||= results.includes("unsure");
    if (kind === "ask" && unsure) return "ask";
  }
  return "none";
}
