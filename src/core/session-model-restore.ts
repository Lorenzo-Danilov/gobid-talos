import { readSessionUsage } from "./session-usage.js";

export function lastSessionModel(sessionDir: string, sessionId: string): string | undefined {
  let latest: { readonly model: string; readonly at: number } | undefined;
  for (const record of readSessionUsage(sessionDir, sessionId).records) {
    if (record.purpose !== undefined && record.purpose !== "context") continue;
    if (record.actor !== undefined || record.sessionId.startsWith("kw-")) continue;
    if (!record.model.trim()) continue;
    if (!latest || record.at >= latest.at) latest = { model: record.model, at: record.at };
  }
  return latest?.model;
}
