import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { validateSessionId } from "./session.js";
import type { EventSink, PlanLimits, Provider, Usage } from "./types.js";
import { storageHealth } from "./storage-health.js";
import { appendSessionRecords, readSessionRecords, sessionLogFile } from "./session-log.js";

export interface SessionUsageRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly model: string;
  readonly providerId: string;
  readonly at: number;
  readonly requestStartedAt?: number;
  readonly usage?: Usage;
  readonly limits?: PlanLimits;
  readonly actor?: string;
  readonly purpose?: "context" | "auxiliary" | "compaction";
}

export function legacyUsagePath(base: string, sessionId: string): string {
  const id = validateSessionId(sessionId);
  const directory = join(base, "usage");
  if (existsSync(directory) && lstatSync(directory).isSymbolicLink()) throw new Error("Usage directory is a link");
  const file = join(directory, `${id}.jsonl`);
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error("Usage file is a link");
  return file;
}

export function saveSessionUsage(base: string, sessionId: string, record: SessionUsageRecord): boolean {
  try {
    storageHealth.write({ directory: base, sessionId, kind: "usage" }, () => {
      appendSessionRecords(base, sessionId, [{ type: "usage", data: record }]);
    });
    return true;
  } catch { return false; }
}

function validRecord(raw: unknown): SessionUsageRecord {
  const r = raw as SessionUsageRecord;
  if (!r || typeof r.id !== "string" || typeof r.model !== "string" || typeof r.providerId !== "string" ||
    typeof r.sessionId !== "string" || !Number.isFinite(r.at)) throw new Error("Invalid usage entry");
  if (r.usage && ![r.usage.inputTokens, r.usage.outputTokens, r.usage.cacheReadTokens ?? 0,
    r.usage.cacheWriteTokens ?? 0].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0)) throw new Error("Invalid token count");
  return r;
}

export function readSessionUsage(base: string, sessionId: string): { records: SessionUsageRecord[]; incomplete: boolean } {
  const records = new Map<string, SessionUsageRecord>();
  let incomplete = false;
  const add = (raw: unknown) => {
    try {
      const r = validRecord(raw);
      if (!records.has(r.id)) records.set(r.id, r);
    } catch { incomplete = true; }
  };
  try {
    const file = legacyUsagePath(base, sessionId);
    if (existsSync(file)) {
      for (const line of readFileSync(file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try { add(JSON.parse(line)); } catch { incomplete = true; }
      }
    }
    const view = readSessionRecords(sessionLogFile(base, sessionId), "usage");
    if (view.corrupt) incomplete = true;
    for (const row of view.records) add(row.data);
  } catch { incomplete = true; }
  return { records: [...records.values()], incomplete };
}

const trackedProviders = new WeakMap<Provider, string>();
export function trackSessionUsage(provider: Provider, base: string, sessionId: string, sink: EventSink, purpose:SessionUsageRecord["purpose"]="context"): Provider {
  const scope = `${base}\n${sessionId}\n${purpose}`;
  if (trackedProviders.get(provider) === scope) return provider;
  const tracked: Provider = { ...provider, id: provider.id, models: provider.models, supportsFastMode: provider.supportsFastMode, ...(provider.countTokens?{countTokens:provider.countTokens.bind(provider)}:{}), complete: async request => {
    const requestStartedAt = Date.now();
    const result = await provider.complete(request);
    const record: SessionUsageRecord = { id: randomUUID(), sessionId, providerId: provider.id,
      model: request.model.startsWith(`${provider.id}/`) ? request.model : `${provider.id}/${request.model}`,
      at: Date.now(), requestStartedAt, purpose:request.usagePurpose??purpose, ...(result.usage ? { usage: result.usage } : {}), ...(result.limits ? { limits: result.limits } : {}) };
    const persisted = saveSessionUsage(base, sessionId, record);
    sink({ type: "usage", record, persisted });
    return result;
  } };
  trackedProviders.set(tracked, scope);
  return tracked;
}
