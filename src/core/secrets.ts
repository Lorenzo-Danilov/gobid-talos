import { ProjectVault, maskVault, vaultRedactions } from "./project-vault.js";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { ToolContext, ToolResultPart } from "./types.js";


const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|rk)-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /(?<=\bBearer\s+)[A-Za-z0-9._~+\/=-]{20,}/,
];

const REDACT_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  ...SECRET_PATTERNS.slice(1).map((re) => new RegExp(re.source, "g")),
];

export function containsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

export function secretShape(value: string): string {
  const prefix = /^[A-Za-z]{1,10}(?:[-_][A-Za-z]{1,8})?[-_:]+(?:\/\/)?/.exec(value)?.[0] ?? "";
  const shown = prefix.length <= 12 && value.length - prefix.length >= 8 ? prefix : "";
  return `<segreto: ${value.length} caratteri${shown ? `, inizia con "${shown}"` : ""}>`;
}

export function redactSecrets(text: string): string {
  let out = text;
  for (const re of REDACT_PATTERNS) {
    out = out.replace(re, (match) => match.startsWith("-----BEGIN")
      ? `<chiave privata: ${match.length} caratteri, contenuto non mostrato>`
      : secretShape(match));
  }
  return out;
}

const ENV_LINE = /^(\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*[=:]\s*)(.*)$/;

export function maskEnvText(text: string): string {
  return text.split("\n").map((line) => {
    const cr = line.endsWith("\r") ? "\r" : "";
    const body = cr ? line.slice(0, -1) : line;
    if (!body.trim() || /^\s*#/.test(body)) return line;
    const match = ENV_LINE.exec(body);
    if (!match) return `<riga nascosta>${cr}`;
    const value = (match[2] ?? "").trim().replace(/^(['"`])([\s\S]*)\1$/, "$2");
    return `${match[1]}${value ? secretShape(value) : "<vuota>"}${cr}`;
  }).join("\n");
}

export type SecretFileKind = "env" | "key";

const ENV_TEMPLATES = new Set(["example", "sample", "template", "dist"]);

export function secretFileKind(path: string): SecretFileKind | null {
  const name = basename(path).toLowerCase();
  if (name === ".env" || name.endsWith(".env") || name === ".dev.vars" || name === ".npmrc") return "env";
  if (name.startsWith(".env.")) return ENV_TEMPLATES.has(name.slice(5)) ? null : "env";
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)$/.test(name) || name.endsWith(".pem") || name.endsWith(".key")) return "key";
  return null;
}

export function secretMaskEnabled(env: NodeJS.ProcessEnv | undefined): boolean {
  return (env ?? process.env)["TALOS_SECRET_MASK"] !== "0";
}

export function maskSecretFile(kind: SecretFileKind, text: string): string {
  return kind === "key"
    ? `<chiave privata o certificato: ${text.length} caratteri, contenuto non mostrato>`
    : maskEnvText(text);
}

export function secretMaskingOn(ctx: Pick<ToolContext, "filePolicy" | "env"> | undefined): boolean {
  return ctx?.filePolicy?.secret !== undefined || secretMaskEnabled(ctx?.env);
}

export function looksSecretValue(value: string): boolean {
  return value.length >= 8
    && !/^(?:true|false|null|none|yes|no)$/i.test(value)
    && !/^\d+(?:[.:]\d+)*$/.test(value)
    && !/^[a-z]+(?:[-_][a-z]+)?$/.test(value)
    && !/^[a-z][a-z0-9+.-]*:\/\/[^@\s]*$/i.test(value)
    && !/^[./~]/.test(value);
}

export function envSecretValues(text: string): string[] {
  const values: string[] = [];
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (/^\s*#/.test(line)) continue;
    const value = (ENV_LINE.exec(line)?.[2] ?? "").trim().replace(/^(['"`])([\s\S]*)\1$/, "$2");
    if (looksSecretValue(value)) values.push(value);
  }
  return values;
}

const SCAN_SKIP = new Set(["node_modules", ".git", "dist", "build", "out", "target", "vendor", ".next", ".venv", "venv", "__pycache__"]);
const SCAN_DEPTH = 3;

type ScanKey = string;
interface RootScan { readonly dirs: ReadonlyMap<string, ScanKey>; readonly files: ReadonlyMap<string, ScanKey>; readonly values: readonly string[] }
const rootScans = new Map<string, RootScan>();
const MAX_CACHED_ROOTS = 32;

function secretScanKey(path: string): ScanKey {
  try { const st = statSync(path, { bigint: true }); return `${st.mtimeNs}:${st.ctimeNs}:${st.size}:${st.ino}`; } catch { return "missing"; }
}

function stillValid(scan: RootScan): boolean {
  for (const [path, key] of scan.dirs) if (secretScanKey(path) !== key) return false;
  for (const [path, key] of scan.files) if (secretScanKey(path) !== key) return false;
  return true;
}

function scanRoot(root: string): RootScan {
  const values: string[] = [], dirs = new Map<string, ScanKey>(), files = new Map<string, ScanKey>();
  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop()!;
    const dirKey = secretScanKey(dir);
    let entries: import("node:fs").Dirent[];
    dirs.set(dir, dirKey);
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth + 1 < SCAN_DEPTH && !SCAN_SKIP.has(entry.name) && !entry.name.startsWith(".")) stack.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile() && secretFileKind(full) === "env") {
        files.set(full, secretScanKey(full));
        try { values.push(...envSecretValues(readFileSync(full, "utf8"))); } catch { }
      }
    }
  }
  return { dirs, files, values };
}

export function projectSecretValues(roots: readonly string[]): readonly string[] {
  const out = new Set<string>();
  for (const root of new Set(roots)) {
    let scan = rootScans.get(root);
    if (!scan || !stillValid(scan)) {
      scan = scanRoot(root);
      rootScans.delete(root); rootScans.set(root, scan);
      while (rootScans.size > MAX_CACHED_ROOTS) rootScans.delete(rootScans.keys().next().value!);
    }
    for (const v of scan.values) out.add(v);
  }
  return [...out];
}

interface CoveredForm { readonly form: string; readonly shape: string }
const MAX_KNOWN_FORMS = 1000;
const knownForms = new Map<string, readonly CoveredForm[]>();

function coveredForms(values: readonly string[]): readonly CoveredForm[] {
  return values.flatMap(value => {
    const known = knownForms.get(value);
    if (known) return known;
    const shape = secretShape(value), forms = vaultRedactions([value]).map(form => ({ form, shape }));
    if (knownForms.size >= MAX_KNOWN_FORMS) knownForms.delete(knownForms.keys().next().value!);
    knownForms.set(value, forms);
    return forms;
  }).sort((first, second) => second.form.length - first.form.length);
}

export function redactText(text: string, values: readonly string[]): string {
  let out = text;
  for (const { form, shape } of coveredForms(values)) if (out.includes(form)) out = out.split(form).join(shape);
  return containsSecret(out) ? redactSecrets(out) : out;
}

function redactDeep(value: unknown, cover: (text: string) => string): unknown {
  if (typeof value === "string") return cover(value);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, cover));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactDeep(item, cover)]));
  }
  return value;
}

const SECRET_VARIABLE = /(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|DSN)(?:_|$)/i;

export function withoutSecretVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name, value]) => !SECRET_VARIABLE.test(name) && !containsSecret(value ?? "")));
}

export function environmentSecretValues(env: NodeJS.ProcessEnv | undefined): string[] {
  return Object.entries(env ?? {}).flatMap(([name, value]) =>
    SECRET_VARIABLE.test(name) && typeof value === "string" && value.length >= 8 ? [value] : []);
}

export function liveSecretValues(ctx: Pick<ToolContext, "filePolicy" | "env" | "cwd" | "fsRoots">): { readonly vault: readonly string[]; readonly other: readonly string[] } {
  const vault = new ProjectVault(ctx.cwd, ctx.env ?? process.env).redactions();
  if (!secretMaskingOn(ctx)) return { vault, other: [] };
  const known = new Set(vault);
  return { vault, other: [...new Set([...projectSecretValues([ctx.cwd, ...ctx.fsRoots ?? []]), ...environmentSecretValues(ctx.env)])].filter(value => !known.has(value)) };
}

export function redactToolResult(ctx: Pick<ToolContext, "filePolicy" | "env" | "cwd" | "fsRoots">, result: ToolResultPart): ToolResultPart {
  const vaultValues = new ProjectVault(ctx.cwd,ctx.env ?? process.env).redactions();
  if (!secretMaskingOn(ctx) && !vaultValues.length) return result;
  const values = [...projectSecretValues([ctx.cwd, ...ctx.fsRoots ?? []]), ...environmentSecretValues(ctx.env)];
  const cover = (text: string) => maskVault(secretMaskingOn(ctx) ? redactText(text, values) : text, vaultValues);
  const output = cover(result.output);
  const content = result.content?.map((part) => {
    if (part.type === "text") return { ...part, text: cover(part.text) };
    if (part.type === "resource" && typeof part.resource?.text === "string") return { ...part, resource: { ...part.resource, text: cover(part.resource.text) } };
    return part;
  });
  const structured = result.structuredContent !== undefined ? redactDeep(result.structuredContent, cover) : undefined;
  if (output === result.output && JSON.stringify(content) === JSON.stringify(result.content)
    && JSON.stringify(structured) === JSON.stringify(result.structuredContent)) return result;
  return {
    ...result, output,
    ...(content ? { content } : {}),
    ...(structured !== undefined ? { structuredContent: structured as ToolResultPart["structuredContent"] } : {}),
  };
}
