import { createReadStream } from "node:fs";
import { opendir, stat } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { SessionUsageRecord } from "../core/session-usage.js";
import { promptTokens } from "./cost-tracker.js";

export interface UsageHistory {
  tokens: number;
  calls: number;
  sessions: number;
  missing: number;
  incomplete: boolean;
  days: Map<string, number>;
  providers: Map<string, number>;
  models: Map<string, number>;
  longestRequestMs: number;
  firstAt?: number;
  lastAt?: number;
}
export const emptyUsageHistory = (): UsageHistory => ({ tokens: 0, calls: 0, sessions: 0, missing: 0, incomplete: false,
  days: new Map(), providers: new Map(), models: new Map(), longestRequestMs: 0 });
export function usageDay(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function* boundedLines(file: string, signal?: AbortSignal): AsyncGenerator<string> {
  const stream = createReadStream(file, { highWaterMark: 64 * 1024, signal });
  const decoder = new StringDecoder("utf8");
  let tail = "", skip = false;
  try {
    for await (const chunk of stream) {
      const parts = decoder.write(chunk as Buffer).split("\n");
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        if (!skip && tail.length + part.length <= 262144) tail += part;
        else { tail = ""; skip = true; }
        if (i < parts.length - 1) {
          if (!skip && tail) yield tail;
          tail = ""; skip = false;
        }
      }
    }
    tail += decoder.end();
    if (tail && !skip) yield tail;
  } finally { stream.destroy(); }
}

type UsageRow = { record: SessionUsageRecord | null; invalid: boolean };
const fileCache = new Map<string, { size: number; mtimeMs: number; rows: UsageRow[]; incomplete: boolean }>();

async function fileRows(path: string, legacy: boolean, signal?: AbortSignal): Promise<{ rows: UsageRow[]; incomplete: boolean } | undefined> {
  let st;
  try { st = await stat(path); } catch { return { rows: [], incomplete: true }; }
  const hit = fileCache.get(path);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit;
  const rows: UsageRow[] = [];
  let incomplete = false;
  try {
    for await (const line of boundedLines(path, signal)) {
      if (signal?.aborted) return undefined;
      if (!legacy && !/^\{"type":"usage"/.test(line)) continue;
      let record: SessionUsageRecord;
      try { const row = JSON.parse(line); record = legacy ? row : row.data; }
      catch { rows.push({ record: null, invalid: true }); continue; }
      if (!record || typeof record.id !== "string" || typeof record.sessionId !== "string" || typeof record.model !== "string"
        || typeof record.providerId !== "string" || !Number.isFinite(record.at) || !Number.isFinite(new Date(record.at).getTime())) {
        rows.push({ record: null, invalid: true }); continue;
      }
      rows.push({ record, invalid: false });
    }
  } catch { if (signal?.aborted) return undefined; incomplete = true; }
  if (signal?.aborted) return undefined;
  const entry = { size: st.size, mtimeMs: st.mtimeMs, rows, incomplete };
  if (!incomplete) fileCache.set(path, entry);
  return entry;
}

export async function readUsageHistory(directory: string, signal?: AbortSignal, progress?: (files: number) => void, onRecord?: (record: SessionUsageRecord) => void): Promise<UsageHistory> {
  const result = emptyUsageHistory();
  const seen = new Set<string>(), sessions = new Set<string>();
  let files = 0;
  const scan = async (dir: string, legacy: boolean) => {
    let entries;
    try { entries = await opendir(dir); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") result.incomplete = true; return; }
    for await (const entry of entries) {
      if (signal?.aborted) return;
      if (!entry.isFile() || !entry.name.endsWith(".jsonl") || entry.name.startsWith(".")
        || (!legacy && /\.(memory\.events|rooms|decisions|contracts|test-failures|kingdom\.bus)\.jsonl$/.test(entry.name))) continue;
      if (++files > 2000 || seen.size >= 250000) { result.incomplete = true; break; }
      const parsed = await fileRows(join(dir, entry.name), legacy, signal);
      if (!parsed) return;
      if (parsed.incomplete) result.incomplete = true;
      for (const { record, invalid } of parsed.rows) {
        if (invalid || !record) { result.incomplete = true; continue; }
        if (seen.has(record.id)) continue;
        if (seen.size >= 250000) { result.incomplete = true; break; }
        seen.add(record.id);
        const usage = record.usage;
        if (!usage || ![usage.inputTokens, usage.outputTokens, usage.cacheReadTokens ?? 0, usage.cacheWriteTokens ?? 0]
          .every(value => typeof value === "number" && Number.isFinite(value) && value >= 0)) { result.missing++; continue; }
        onRecord?.(record);
        const tokens = promptTokens(usage) + usage.outputTokens;
        result.tokens += tokens; result.calls++;
        sessions.add(record.sessionId);
        result.days.set(usageDay(record.at), (result.days.get(usageDay(record.at)) ?? 0) + tokens);
        result.providers.set(record.providerId, (result.providers.get(record.providerId) ?? 0) + tokens);
        result.models.set(record.model, (result.models.get(record.model) ?? 0) + tokens);
        result.firstAt = Math.min(result.firstAt ?? record.at, record.at);
        result.lastAt = Math.max(result.lastAt ?? record.at, record.at);
        if (Number.isFinite(record.requestStartedAt) && record.requestStartedAt! <= record.at)
          result.longestRequestMs = Math.max(result.longestRequestMs, record.at - record.requestStartedAt!);
      }
      if (files % 10 === 0) { progress?.(files); await new Promise<void>(resolve => setImmediate(resolve)); }
    }
  };
  await scan(directory, false);
  if (!signal?.aborted && files <= 2000 && seen.size < 250000) await scan(join(directory, "usage"), true);
  result.sessions = sessions.size;
  return result;
}
