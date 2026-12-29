import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ContextCandidate } from "./context-candidate.js";
import type { ContextSearchIndex } from "./context-search-index.js";
import type { RetrievedCandidate } from "./context-retriever.js";
import { openTalosMem, talosMemOptions, type TalosMem } from "./talosmem-store.js";
import { talosRecall, talosTopics, type TalosTopic } from "./talosmem-recall.js";
import { plainScope } from "../core/session-layout.js";

const MAX_OPEN = 8;
const open = new Map<string, TalosMem | null>();

export function capsuleEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env["TALOS_MEMORY_CAPSULE"] !== "0";
}

export function capsulePath(sessionDir: string, scopeId: string, key: string): string | undefined {
  const id = plainScope(scopeId);
  if (!id) return undefined;
  return join(sessionDir, id, `memoria-${createHash("sha1").update(key).digest("hex").slice(0, 10)}.talosmem`);
}

function poolSignature(signature: string, pool: readonly ContextCandidate[]): string {
  if (!signature) return signature;
  const hash = createHash("sha1");
  for (const candidate of pool) hash.update(candidate.id + "\n");
  return `${signature}:${pool.length}:${hash.digest("hex").slice(0, 12)}`;
}

export function syncedCapsule(path: string, pool: readonly ContextCandidate[], signature: string, index?: ContextSearchIndex): TalosMem | undefined {
  try {
    let capsule = open.get(path);
    if (capsule === undefined) {
      mkdirSync(join(path, ".."), { recursive: true });
      capsule = openTalosMem(path, talosMemOptions()) ?? null;
      open.set(path, capsule);
      while (open.size > MAX_OPEN) {
        const [oldest, handle] = open.entries().next().value!;
        try { handle?.close(); } catch { }
        open.delete(oldest);
      }
    }
    if (!capsule) return undefined;
    capsule.sync(pool, poolSignature(signature, pool), index);
    return capsule;
  } catch {
    return undefined;
  }
}

export function safeCapsuleRecall(capsule: TalosMem, query: string, limit: number): readonly RetrievedCandidate[] | undefined {
  try {
    const results = talosRecall(capsule.model, query, { limit }).results;
    capsule.touch(results.map((item) => item.candidate.id));
    return results;
  } catch { return undefined; }
}

export function safeCapsuleTopics(capsule: TalosMem, query: string, limit: number): readonly TalosTopic[] | undefined {
  try { return talosTopics(capsule.model, query, limit); } catch { return undefined; }
}

export function closeCapsules(): void {
  for (const handle of open.values()) { try { handle?.close(); } catch { } }
  open.clear();
}
