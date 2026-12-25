import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { resolveWord, walkShell, type ShellCall, type ShellWord } from "../tools/shell-walk.js";
import { homeDirFromEnv } from "./env-paths.js";
import { resolveFsPath } from "./fs-path.js";
import { permissionGlob } from "./permission-glob.js";

type RuleKind = "allow" | "ask" | "deny";

export const SEARCH_TOOLS: ReadonlySet<string> = new Set(["grep", "glob", "list_dir", "code_search", "code_map"]);
const READING_TOOLS: ReadonlySet<string> = new Set([...SEARCH_TOOLS, "read_file", "edit_file", "mermaid_render"]);
const WRITING_TOOLS: ReadonlySet<string> = new Set(["write_file", "edit_file"]);
const NAMES_ONLY = new Set(["echo", "printf", "ls", "test", "[", "stat", "rm", "rmdir", "touch", "mkdir", "chmod", "chown", "realpath", "readlink", "basename", "dirname", "cd", "pushd"]);
const CHANGES_FILES = new Set(["rm", "rmdir", "mv", "cp", "tee", "touch", "truncate", "dd", "ln", "chmod", "chown", "install", "rsync", "shred", "unlink", "patch"]);

export function canonicalRulePath(path: string): string {
  let parent = path;
  const tail: string[] = [];
  while (!existsSync(parent) && dirname(parent) !== parent) { tail.unshift(basename(parent)); parent = dirname(parent); }
  try { return resolve(realpathSync(parent), ...tail); } catch { return path; }
}

export function pathRuleCovers(ruleTool: string, toolName: string, kind: RuleKind): boolean {
  if (ruleTool === toolName) return true;
  if (kind === "allow") return false;
  return ruleTool === "read_file" && READING_TOOLS.has(toolName) || WRITING_TOOLS.has(ruleTool) && WRITING_TOOLS.has(toolName);
}

function foldsCase(path: string): boolean {
  return process.platform === "win32" || process.platform === "darwin" || /^\/mnt\/[a-z]\//i.test(path);
}

function rulePaths(pattern: string, cwd: string, env: NodeJS.ProcessEnv): readonly string[] {
  const rooted = pattern.startsWith("//") ? pattern.slice(1) : pattern.startsWith("~/") ? join(homeDirFromEnv(env), pattern.slice(2)) : resolve(cwd, pattern.replace(/^\//, ""));
  const forward = rooted.replace(/\\/g, "/"), wild = forward.search(/[*?]/), fixed = wild < 0 ? forward : forward.slice(0, forward.lastIndexOf("/", wild));
  return [...new Set([forward, canonicalRulePath(fixed || "/").replace(/\\/g, "/").replace(/\/$/, "") + forward.slice(fixed.length)])];
}

export function pathMatchesRule(pattern: string, path: string, cwd: string, env: NodeJS.ProcessEnv, kind: RuleKind, folder = false): boolean {
  const strict = kind !== "allow", rules = strict ? rulePaths(pattern, cwd, env) : rulePaths(pattern, cwd, env).slice(0, 1);
  const matches = (candidate: string): boolean => {
    const forward = candidate.replace(/\\/g, "/"), fold = strict && foldsCase(candidate) ? (text: string) => text.toLowerCase() : (text: string) => text;
    return rules.some(rule => permissionGlob(fold(rule), fold(forward), true) || folder && permissionGlob(fold(rule), fold(forward) + "/", true))
      || !pattern.includes("/") && permissionGlob(fold(pattern), fold(basename(candidate)), true);
  };
  const actual = canonicalRulePath(path);
  return strict ? matches(path) || matches(actual) : matches(path) && matches(actual);
}

export function callPathBanned(pattern: string, toolName: string, raw: unknown, cwd: string, env: NodeJS.ProcessEnv, kind: RuleKind): boolean {
  const path = String(raw ?? ".").trim() || ".";
  return pathMatchesRule(pattern, resolveFsPath(cwd, path), cwd, env, kind, SEARCH_TOOLS.has(toolName));
}

const wordParts = (word: ShellWord): readonly ShellWord[] => {
  const parts = [word.text, ...[...word.text.matchAll(/[=@:,]|^-[A-Za-z]/g)].map(match => word.text.slice(match.index + match[0].length))];
  return [...new Set(parts)].filter(Boolean).map(text => text === word.text ? word : { ...word, text, unquoted: text });
};

function touched(call: ShellCall, writes: boolean): readonly ShellWord[] {
  const redirected = call.redirects.filter(item => writes === item.writes).map(item => item.word);
  if (!writes) return NAMES_ONLY.has(call.program) ? redirected : [...redirected, ...call.args.flatMap(wordParts)];
  const changes = CHANGES_FILES.has(call.program) || /^(?:sed|perl)$/.test(call.program) && call.args.some(word => /^-[a-zA-Z]*i/.test(word.text) || word.text.startsWith("--in-place"));
  return changes ? [...redirected, ...call.args.flatMap(wordParts)] : redirected;
}

export function commandTouchesBannedPath(ruleTool: string, pattern: string, command: string, cwd: string, env: NodeJS.ProcessEnv, kind: RuleKind): boolean {
  const home = { ...env, HOME: homeDirFromEnv(env) }, writes = WRITING_TOOLS.has(ruleTool);
  let found = false;
  walkShell(command, cwd, call => {
    found ||= touched(call, writes).some(word => {
      const path = resolveWord(word, call.cwd, home);
      if (!path) return false;
      const wild = /[*?]/.test(word.unquoted) && !/[*?]/.test(pattern);
      return pathMatchesRule(pattern, path, cwd, env, kind) || wild && rulePaths(pattern, cwd, env).some(rule => permissionGlob(path, rule, true));
    });
  }, home);
  return found;
}
