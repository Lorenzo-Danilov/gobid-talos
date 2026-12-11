import { readFileSync, statSync } from "node:fs";
import { relative } from "node:path";

export const VAULT_CATEGORIES = ["secret", "env"] as const;
export type VaultCategory = typeof VAULT_CATEGORIES[number];
export type VaultSource =
  | { readonly kind: "file"; readonly path: string; readonly key: string }
  | { readonly kind: "process"; readonly key: string };
export interface VaultEntryMeta { readonly category: VaultCategory; readonly source?: VaultSource }
export interface VaultEntry extends VaultEntryMeta { readonly name: string; readonly live: boolean }

const ESCAPES: Readonly<Record<string, string>> = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };
const MAX_DOTENV_BYTES = 1_048_576;
const MAX_VALUE_BYTES = 65_536;

function closingQuote(body: string, quote: string): number {
  for (let position = 0; position < body.length; position++) {
    if (body[position] === "\\" && quote === '"') { position++; continue; }
    if (body[position] === quote) return position;
  }
  return -1;
}

export function parseDotenv(text: string): Record<string, string> {
  const values: Record<string, string> = Object.create(null);
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (let index = 0; index < rows.length; index++) {
    const assignment = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*)$/.exec(rows[index]!);
    if (!assignment) continue;
    const name = assignment[1]!, raw = assignment[2]!, quote = raw[0];
    if (quote === '"' || quote === "'" || quote === "`") {
      let body = raw.slice(1), end = closingQuote(body, quote);
      while (end < 0 && index + 1 < rows.length) { body += "\n" + rows[++index]; end = closingQuote(body, quote); }
      if (end < 0) continue;
      const value = body.slice(0, end);
      values[name] = quote === '"' ? value.replace(/\\([nrt"\\])/g, (_match, code: string) => ESCAPES[code]!) : value;
    } else values[name] = raw.replace(/[ \t]+#.*$/, "").trim();
  }
  return values;
}

const fileCache = new Map<string, { readonly stamp: string; readonly values: Readonly<Record<string, string>> }>();

export function dotenvFileValues(path: string): Readonly<Record<string, string>> | undefined {
  let stamp: string;
  try {
    const stat = statSync(path, { bigint: true });
    if (!stat.isFile() || stat.size > BigInt(MAX_DOTENV_BYTES)) return undefined;
    stamp = `${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}:${stat.ino}`;
  } catch { return undefined; }
  const cached = fileCache.get(path);
  if (cached?.stamp === stamp) return cached.values;
  let values: Record<string, string>;
  try { values = parseDotenv(readFileSync(path, "utf8")); } catch { return undefined; }
  fileCache.delete(path); fileCache.set(path, { stamp, values });
  while (fileCache.size > 64) fileCache.delete(fileCache.keys().next().value!);
  return values;
}

export function usableVaultValue(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !value.includes("\0") && Buffer.byteLength(value) <= MAX_VALUE_BYTES;
}

export function liveSourceValue(source: VaultSource, env: NodeJS.ProcessEnv): string | undefined {
  const value = source.kind === "file" ? dotenvFileValues(source.path)?.[source.key] : env[source.key];
  return usableVaultValue(value) ? value : undefined;
}

export function describeVaultSource(source: VaultSource | undefined, cwd: string): string | undefined {
  if (!source) return undefined;
  if (source.kind === "process") return `env:${source.key}`;
  const path = relative(cwd, source.path).replace(/\\/g, "/");
  return `${path.startsWith("..") ? source.path : path}#${source.key}`;
}

export function publicVaultEntry(entry: VaultEntry, cwd: string): Record<string, unknown> {
  const source = describeVaultSource(entry.source, cwd);
  return { name: entry.name, category: entry.category, ...(source ? { source, linked: true, live: entry.live } : {}) };
}

export function parseVaultMeta(raw: unknown, validName: (name: unknown) => string): Record<string, VaultEntryMeta> {
  const result: Record<string, VaultEntryMeta> = Object.create(null);
  const entries = raw && typeof raw === "object" && (raw as { version?: unknown }).version === 1 ? (raw as { entries?: unknown }).entries : undefined;
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return result;
  for (const [name, value] of Object.entries(entries)) {
    try { validName(name); } catch { continue; }
    const item = value as { category?: unknown; source?: { kind?: unknown; path?: unknown; key?: unknown } } | null;
    if (!item || !VAULT_CATEGORIES.includes(item.category as VaultCategory)) continue;
    const source = item.source;
    const key = typeof source?.key === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(source.key) ? source.key : undefined;
    const parsed: VaultSource | undefined = !source || !key ? undefined
      : source.kind === "file" && typeof source.path === "string" && source.path ? { kind: "file", path: source.path, key }
      : source.kind === "process" ? { kind: "process", key } : undefined;
    result[name] = { category: item.category as VaultCategory, ...(parsed ? { source: parsed } : {}) };
  }
  return result;
}
