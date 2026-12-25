import { readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { talosConfigDir } from "./env-paths.js";
import { redactSecrets, secretShape } from "./secrets.js";

export type CredentialFileKind = "secret" | "settings";

const STORES = ["mcp-credentials.json", "openrouter.json", "plugin-secrets.json"] as const;
const SETTINGS = "config.json";
const SECRET_FIELD = /key$|token$|secret|passw|credential|authorization|cookie|headers/i;
const foldsCase = process.platform === "win32" || process.platform === "darwin";
const comparable = (path: string): string => foldsCase ? path.toLowerCase() : path;
const MAX_LINKS = 40;
const isUnder = (root: string, path: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

export function canonicalPath(path: string, links = 0): string {
  const absolute = resolve(path);
  for (let parent = absolute; ; parent = dirname(parent)) {
    const rest = relative(parent, absolute);
    try { return resolve(realpathSync.native(parent), rest); } catch { }
    if (links < MAX_LINKS) {
      let target: string | undefined;
      try { target = readlinkSync(parent); } catch { }
      if (target !== undefined) return canonicalPath(resolve(dirname(parent), target, rest), links + 1);
    }
    if (dirname(parent) === parent) return absolute;
  }
}

function configRoots(env: NodeJS.ProcessEnv): readonly string[] {
  const roots = [talosConfigDir(env), talosConfigDir(process.env)].map(path => resolve(path));
  return [...new Set([...roots, ...roots.map(canonicalPath)].map(comparable))];
}

function accountFiles(env: NodeJS.ProcessEnv): readonly string[] {
  const files = [
    join(env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude"), ".credentials.json"),
    join(env["CODEX_HOME"] || join(homedir(), ".codex"), "auth.json"),
    join(env["GEMINI_CLI_HOME"] || homedir(), ".gemini", "oauth_creds.json"),
  ].map(path => resolve(path));
  return [...new Set([...files, ...files.map(canonicalPath)].map(comparable))];
}

function kindInRoot(root: string, path: string): CredentialFileKind | undefined {
  if (!isUnder(root, path) || path === root) return undefined;
  const parts = relative(root, path).split(sep), name = parts[0]!;
  if (name === "scope-secrets" || parts[0] === "projects" && parts[2] === "vault") return "secret";
  if (parts.length > 1) return undefined;
  if (name === SETTINGS) return "settings";
  return [...STORES, SETTINGS].some(store => name === store || name.startsWith(store + ".") && !name.endsWith(".lock")) ? "secret" : undefined;
}

export function credentialClassifier(env: NodeJS.ProcessEnv = process.env): (path: string) => CredentialFileKind | undefined {
  const roots = configRoots(env), accounts = accountFiles(env);
  return path => {
    const target = comparable(path);
    if (accounts.includes(target)) return "secret";
    for (const root of roots) { const kind = kindInRoot(root, target); if (kind) return kind; }
    return undefined;
  };
}

function linkedCredential(path: string, env: NodeJS.ProcessEnv): boolean {
  try {
    const info = statSync(path, { bigint: true });
    if (!info.isFile() || info.nlink < 2n) return false;
    return [...configRoots(env).flatMap(root => [...STORES, SETTINGS].map(name => join(root, name))), ...accountFiles(env)].some(file => {
      try { const own = statSync(file, { bigint: true }); return own.ino === info.ino && own.dev === info.dev; } catch { return false; }
    });
  } catch { return false; }
}

function holdsCredentials(path: string, env: NodeJS.ProcessEnv): boolean {
  const target = comparable(path);
  return [...configRoots(env).flatMap(root => [root, join(root, "projects")]), ...accountFiles(env)].some(item => isUnder(target, item))
    || configRoots(env).some(root => isUnder(join(root, "projects"), target) && relative(join(root, "projects"), target).split(sep).length === 1);
}

export function guardCredentialPath(path: string, mode: "read" | "write", env: NodeJS.ProcessEnv = process.env, allowSettings = false): void {
  const classify = credentialClassifier(env), absolute = resolve(path), real = canonicalPath(absolute);
  const direct = classify(absolute), resolved = classify(real);
  const refuse = (reason: string): never => { throw new Error("percorso protetto: " + basename(absolute) + " " + reason); };
  if (direct === "secret" || resolved === "secret" || linkedCredential(real, env)) refuse("contiene le credenziali salvate da Talos e non e' accessibile agli strumenti file");
  if (direct === "settings" || resolved === "settings") {
    if (mode === "write") refuse("contiene impostazioni e chiavi di Talos: modificalo con /settings, /login o a mano");
    if (!allowSettings || direct !== "settings") refuse("contiene impostazioni e chiavi di Talos: leggilo con read_file dal suo percorso reale, con le chiavi mascherate");
  }
  if (mode === "write" && (holdsCredentials(absolute, env) || holdsCredentials(real, env))) refuse("e' una cartella che contiene le credenziali di Talos");
}

export function isTalosSettings(path: string, env?: NodeJS.ProcessEnv): boolean {
  return basename(path).toLowerCase() === SETTINGS && credentialClassifier(env)(resolve(path)) === "settings";
}

export function agentVisible(env: NodeJS.ProcessEnv | undefined, visible?: (path: string) => boolean): (path: string) => boolean {
  const classify = credentialClassifier(env);
  return path => classify(path) === undefined && (visible?.(path) ?? true);
}

function secretStrings(value: unknown, hidden: boolean): readonly string[] {
  if (typeof value === "string") return hidden && value ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(item => secretStrings(item, hidden));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, item]) => secretStrings(item, hidden || SECRET_FIELD.test(name) || name === "env"));
}

export function maskTalosSettings(text: string): string {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return "<impostazioni non leggibili: contenuto non mostrato>"; }
  const secrets = [...new Set(secretStrings(parsed, false))].sort((left, right) => right.length - left.length);
  const source = secrets.length ? JSON.stringify(parsed, (_name, value: unknown) => typeof value === "string" && secrets.includes(value) ? secretShape(value) : value, 2) : text;
  return redactSecrets(source);
}
