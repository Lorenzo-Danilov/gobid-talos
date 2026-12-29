import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { collectCandidates } from "./candidate-collector.js";
import { ContextStoreReader } from "./context-store-reader.js";
import { buildMemoryPacket, clampMemoryPacket } from "./memory-packet.js";
import { retrieve, type RetrievedCandidate } from "./context-retriever.js";
import { ContextSearchIndex } from "./context-search-index.js";
import { buildClusterIndex, recallTopics, retrieveClustered, topicSummary, type ClusterIndex, type TopicSummary } from "./context-clusters.js";
import { capsuleEnabled, capsulePath, closeCapsules, safeCapsuleRecall, safeCapsuleTopics, syncedCapsule } from "./context-capsule-store.js";
import type { TalosMem } from "./talosmem-store.js";
import { projectMemoryScopes, clearContextScopeIndexes } from "./context-scope-index.js";
import type { ContextCandidate } from "./context-candidate.js";
import { plainScope } from "../core/session-layout.js";
import { sessionRecordsSignature, type SessionRecordType } from "../core/session-log.js";

const STORE_SUFFIXES = [".memory.events.jsonl", ".rooms.jsonl", ".decisions.jsonl", ".contracts.jsonl", ".castle.json", ".vision.json"];
const FABRIC_DIR = "context-fabric";
const MAX_CACHED_SCOPES = 8;
const LOG_TYPES: readonly SessionRecordType[] = ["memory", "room", "rooms"];
const DIRECTORY_LOG_TYPES: readonly SessionRecordType[] = [...LOG_TYPES, "context_frame"];
const NOT_SCOPE_LOG = /\.(memory\.events|rooms|decisions|contracts|test-failures|kingdom\.bus)\.jsonl$/;

function logSignature(sessionDir: string, scope: string, types = LOG_TYPES): string {
  const id = plainScope(scope);
  if (!id) return "none";
  try { return sessionRecordsSignature(join(sessionDir, `${id}.jsonl`), types); } catch { return "error"; }
}

export interface ContextSnapshotInput {
  readonly sessionDir: string;
  readonly scopeId: string;
  readonly projectKey?: string;
  readonly sharedProjectMemory?: boolean;
  readonly indexed?: boolean;
  readonly planScopeId?: string;
}
export interface ContextStoreSnapshot {
  readonly key: string;
  readonly signature: string;
  readonly pool: readonly ContextCandidate[];
  readonly index?: ContextSearchIndex;
  packet(maxChars: number): string;
  retrieve(query: string, limit: number): readonly RetrievedCandidate[];
  topics?(query: string, limit?: number): readonly TopicSummary[];
  builtClusters?(): ClusterIndex | undefined;
}
const cache = new Map<string, ContextStoreSnapshot>();

export function storeSignature(sessionDir: string, scopes?: readonly string[]): string {
  if (!scopes) return legacyStoreSignature(sessionDir);
  try { statSync(sessionDir); } catch { return ""; }
  const hash = createHash("sha256");
  for (const scope of [...new Set(scopes)].sort()) for (const suffix of STORE_SUFFIXES) {
    const name = scope + suffix;
    try {
      const stat = statSync(join(sessionDir, name));
      hash.update(name + ":" + stat.size + ":" + stat.mtimeMs + ":" + stat.ctimeMs + "\n");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return "";
      hash.update(name + ":missing\n");
    }
  }
  for (const scope of [...new Set(scopes)].sort()) hash.update(`log:${scope}:${logSignature(sessionDir, scope)}\n`);
  return hash.digest("hex");
}

function legacyStoreSignature(sessionDir: string): string {
  let names: string[];
  try {
    names = readdirSync(sessionDir);
  } catch {
    return "";
  }
  const hash = createHash("sha1");
  let counted = 0;
  for (const name of names.sort()) {
    if (name.endsWith(".jsonl") && !name.startsWith(".") && !NOT_SCOPE_LOG.test(name)) {
      const signature = logSignature(sessionDir, name.slice(0, -".jsonl".length), DIRECTORY_LOG_TYPES);
      if (signature !== "none" && !/:(0,)*0$/.test(signature)) {
        hash.update(`log:${name}:${signature}\n`);
        counted += 1;
      }
      continue;
    }
    if (!STORE_SUFFIXES.some((suffix) => name.endsWith(suffix))) continue;
    try {
      const st = statSync(join(sessionDir, name));
      hash.update(`${name}:${st.size}:${st.mtimeMs}\n`);
      counted += 1;
    } catch {
      hash.update(`${name}:gone\n`);
    }
  }
  try {
    const fabricDir = join(sessionDir, FABRIC_DIR);
    const frames = readdirSync(fabricDir).filter((name) => name.endsWith(".json")).sort();
    hash.update(`fabric-count:${frames.length}\n`);
    for (const name of frames) {
      const st = statSync(join(fabricDir, name));
      hash.update(`fabric:${name}:${st.size}:${st.mtimeMs}\n`);
    }
  } catch {
    hash.update("fabric:none\n");
  }
  return `${counted}-${hash.digest("hex").slice(0, 16)}`;
}


export function loadContextStoreSnapshot(input: ContextSnapshotInput): ContextStoreSnapshot {
  const indexed = input.indexed ?? process.env["TALOS_CONTEXT_INDEX"] !== "0";
  const shared = input.sharedProjectMemory === true;
  const key = JSON.stringify([input.sessionDir, input.scopeId, input.projectKey, input.planScopeId, indexed, shared]);
  const projectScopes = !shared ? [] : indexed
    ? (input.projectKey ? projectMemoryScopes(input.sessionDir, input.projectKey) : []).filter((scope) => scope !== input.scopeId).sort()
    : undefined;
  const scopes = indexed || !shared ? [input.scopeId, ...(projectScopes ?? []), ...(input.planScopeId ? [input.planScopeId] : [])] : undefined;
  const signature = storeSignature(input.sessionDir, scopes);
  const previous = cache.get(key);
  if (signature && previous?.signature === signature) {
    cache.delete(key); cache.set(key, previous);
    return previous;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = storeSignature(input.sessionDir, scopes);
    const snapshot = buildSnapshot(input, key, before, projectScopes, indexed, previous);
    if (before !== storeSignature(input.sessionDir, scopes)) continue;
    if (before) {
      cache.delete(key); cache.set(key, snapshot);
      while (cache.size > MAX_CACHED_SCOPES) cache.delete(cache.keys().next().value!);
    }
    return snapshot;
  }
  throw new Error("gli store di contesto stanno cambiando: snapshot coerente non disponibile");
}

function buildSnapshot(
  input: ContextSnapshotInput, key: string, signature: string, projectScopes: readonly string[] | undefined,
  indexed: boolean, previous?: ContextStoreSnapshot,
): ContextStoreSnapshot {
  const reader = new ContextStoreReader(input.sessionDir);
  const pool = collectCandidates({ ...input, ...(projectScopes ? { projectScopes } : {}),
    ...(indexed ? {} : { limit: 1000 }) }, reader);
  const index = indexed ? new ContextSearchIndex(pool, previous?.index) : undefined;
  const recent = new Map<string, number>();
  for (const candidate of pool) if (candidate.scopeId) recent.set(candidate.scopeId, Math.max(recent.get(candidate.scopeId) ?? 0, candidate.createdAt));
  const packetScopes = projectScopes?.slice().sort((a, b) => (recent.get(b) ?? 0) - (recent.get(a) ?? 0) || a.localeCompare(b)).slice(0, 6);
  const packet = buildMemoryPacket({ ...input, maxChars: Number.MAX_SAFE_INTEGER,
    ...(packetScopes ? { projectScopes: packetScopes } : {}) }, reader);
  const retrievals = new Map<string, readonly RetrievedCandidate[]>();
  const clustered = indexed && process.env["TALOS_RECALL_CLUSTER"] === "1";
  let clusterIndex: ClusterIndex | undefined;
  const clusters = (): ClusterIndex | undefined => index ? (clusterIndex ??= buildClusterIndex(index, {}, previous?.builtClusters?.())) : undefined;
  const path = capsuleEnabled() ? capsulePath(input.sessionDir, input.scopeId, key) : undefined;
  let capsule: TalosMem | undefined | null;
  const capsuleFor = (): TalosMem | undefined => {
    if (capsule === undefined) capsule = (path && syncedCapsule(path, pool, signature, index)) || null;
    return capsule ?? undefined;
  };
  return {
    key, signature, pool, ...(index ? { index } : {}),
    packet: (maxChars) => clampMemoryPacket(packet, maxChars > 0 ? maxChars : 12_000),
    retrieve(query, limit) {
      const key = JSON.stringify([query, limit]);
      const cached = retrievals.get(key);
      if (cached) return cached;
      const file = capsuleFor();
      const fromCapsule = file ? safeCapsuleRecall(file, query, limit) : undefined;
      const groups = !fromCapsule && clustered ? clusters() : undefined;
      const ranked = fromCapsule ?? (index && groups
        ? retrieveClustered(pool, index, groups, { query, limit }).results
        : retrieve(pool, { query, limit, ...(index ? { index } : { legacy: true }) }));
      if (retrievals.size >= 64) retrievals.delete(retrievals.keys().next().value!);
      retrievals.set(key, ranked);
      return ranked;
    },
    topics(query, limit = 5) {
      const file = capsuleFor();
      const fromCapsule = file ? safeCapsuleTopics(file, query, limit) : undefined;
      if (fromCapsule) return fromCapsule;
      const groups = clusters();
      return groups ? recallTopics(groups, query, { limit }).map(topicSummary) : [];
    },
    builtClusters: () => clusterIndex,
  };
}

export function invalidateContextSnapshots(): void { cache.clear(); clearContextScopeIndexes(); closeCapsules(); }
