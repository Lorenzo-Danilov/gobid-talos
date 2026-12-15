import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RegisteredTool, ToolDef } from "../core/types.js";
import { catalogRevision, protocolCatalog, type ProtocolRegistry } from "./protocol-catalog.js";


const MAX_REVISIONS = 24;
const FILE = "contract-revisions.json";

interface Snapshot {
  readonly contracts: Readonly<Record<string, string>>;
  readonly handlers?: ReadonlyMap<string, RegisteredTool | undefined>;
  readonly owner?: ProtocolRegistry;
}

const memory = new Map<string, Snapshot>();
const persisted = new Set<string>();

export function contractFingerprint(def: ToolDef): string {
  return createHash("sha256").update(JSON.stringify([def.name, def.description, def.inputSchema, def.outputSchema ?? null]))
    .digest("hex").slice(0, 24);
}

function readLedger(sessionDir: string): Record<string, Record<string, string>> {
  try {
    const parsed = JSON.parse(readFileSync(join(sessionDir, FILE), "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, Record<string, string>> : {};
  } catch { return {}; }
}

function persistLedger(sessionDir: string, revision: string, contracts: Record<string, string>): void {
  try {
    const entries = Object.entries(readLedger(sessionDir)).filter(([key]) => key !== revision);
    const next = Object.fromEntries([...entries, [revision, contracts]].slice(-MAX_REVISIONS));
    mkdirSync(sessionDir, { recursive: true });
    const tmp = join(sessionDir, `${FILE}.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify(next), "utf8");
    renameSync(tmp, join(sessionDir, FILE));
  } catch { }
}

export function recordRevision(registry: ProtocolRegistry, sessionDir?: string): string {
  const catalog = protocolCatalog(registry);
  const revision = catalog.revision;
  let snapshot = memory.get(revision);
  if (!snapshot) {
    const contracts: Record<string, string> = {};
    const handlers = new Map<string, RegisteredTool | undefined>();
    for (const [name, def] of catalog.tools) { contracts[name] = contractFingerprint(def); handlers.set(name, registry.get(name)); }
    snapshot = { contracts, handlers, owner: registry };
    memory.set(revision, snapshot);
    while (memory.size > MAX_REVISIONS) memory.delete(memory.keys().next().value!);
  }
  const persistKey = `${sessionDir ?? ""}\0${revision}`;
  if (sessionDir && !persisted.has(persistKey)) { persistLedger(sessionDir, revision, { ...snapshot.contracts }); persisted.add(persistKey); }
  return revision;
}

function snapshotOf(registry: ProtocolRegistry, revision: string, sessionDir?: string): Snapshot | undefined {
  const known = memory.get(revision);
  if (known?.owner === registry) return known;
  const contracts = sessionDir ? readLedger(sessionDir)[revision] : undefined;
  return contracts && typeof contracts === "object" ? { contracts } : undefined;
}

export function knownRevision(registry: ProtocolRegistry, revision: string, sessionDir?: string): boolean {
  return revision === catalogRevision(registry) || snapshotOf(registry, revision, sessionDir) !== undefined;
}

export function contractStillValid(registry: ProtocolRegistry, revision: string, name: string, sessionDir?: string): boolean {
  if (revision === catalogRevision(registry)) return true;
  const snapshot = snapshotOf(registry, revision, sessionDir);
  const def = protocolCatalog(registry).tools.get(name);
  if (!snapshot || !def || snapshot.contracts[name] !== contractFingerprint(def)) return false;
  return snapshot.owner !== registry || snapshot.handlers?.get(name) === registry.get(name);
}
