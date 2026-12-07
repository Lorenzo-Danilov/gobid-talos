import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { CATALOG_PROVIDER_NAME, lazyModelCatalog, type ModelCatalog } from "./model-catalog.js";

const MAX_BYTES = 24 * 1024 * 1024;
const VERSION = /^[0-9]+-[0-9a-f-]{36}$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function readJson(path: string): unknown {
  if (statSync(path).size > MAX_BYTES) throw new Error("catalog file too large");
  return JSON.parse(readFileSync(path, "utf8"));
}

export function splitCatalogRoot(monolithicPath: string): string {
  return monolithicPath.replace(/\.json$/, "") + ".d";
}

function providerFile(name: string): string {
  return `p-${name}.json`;
}

function readIndex(root: string): { readonly fetchedAt: number; readonly version: string; readonly sourceMtimeMs: number; readonly providers: readonly string[] } | undefined {
  try {
    const index = record(readJson(join(root, "index.json")));
    const version = typeof index["version"] === "string" && VERSION.test(index["version"]) ? index["version"] : undefined;
    const counts = record(index["providers"]);
    const providers = Object.keys(counts).filter(name => CATALOG_PROVIDER_NAME.test(name) && typeof counts[name] === "number" && (counts[name] as number) > 0);
    if (!version) return undefined;
    return { fetchedAt: Number(index["fetchedAt"]) || 0, version, sourceMtimeMs: Number(index["sourceMtimeMs"]) || 0, providers };
  } catch { return undefined; }
}

export function readSplitCatalog(monolithicPath: string): { readonly catalog: ModelCatalog; readonly fetchedAt: number } | undefined {
  const root = splitCatalogRoot(monolithicPath);
  const index = readIndex(root);
  if (!index || !index.providers.length) return undefined;
  try { if (Math.trunc(statSync(monolithicPath).mtimeMs) !== index.sourceMtimeMs) return undefined; } catch { return undefined; }
  const directory = join(root, index.version);
  return { fetchedAt: index.fetchedAt, catalog: lazyModelCatalog(index.providers, name => readJson(join(directory, providerFile(name)))) };
}

export function writeSplitCatalog(monolithicPath: string, data: unknown, fetchedAt: number): void {
  const root = splitCatalogRoot(monolithicPath);
  const previous = readIndex(root)?.version;
  const version = `${Math.max(0, Math.trunc(fetchedAt))}-${randomUUID()}`, directory = join(root, version);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const providers: Record<string, number> = {};
  for (const [name, raw] of Object.entries(record(data))) {
    if (!CATALOG_PROVIDER_NAME.test(name)) continue;
    const count = Object.keys(record(record(raw)["models"])).length;
    if (!count) continue;
    writeFileSync(join(directory, providerFile(name)), JSON.stringify(raw), { encoding: "utf8", mode: 0o600 });
    providers[name] = count;
  }
  const temp = join(root, `index.${randomUUID()}.tmp`);
  writeFileSync(temp, JSON.stringify({ fetchedAt, version, sourceMtimeMs: Math.trunc(statSync(monolithicPath).mtimeMs), providers }), { encoding: "utf8", mode: 0o600 });
  renameSync(temp, join(root, "index.json"));
  for (const entry of readdirSync(root)) {
    if (entry === "index.json" || entry === version || entry === previous || entry.endsWith(".tmp")) continue;
    if (VERSION.test(entry)) rmSync(join(root, entry), { recursive: true, force: true });
  }
}
