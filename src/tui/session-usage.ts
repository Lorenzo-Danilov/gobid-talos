import type { AgentEvent, PlanLimits, Usage } from "../core/types.js";
import { readSessionUsage, saveSessionUsage, type SessionUsageRecord } from "../core/session-usage.js";
import type { CostTracker } from "./cost-tracker.js";
import { ContextMeter } from "./context-meter.js";
import { RestingCache } from "../core/resting-cache.js";

export const isSubscription = (providerId: string): boolean => providerId === "chatgpt" || providerId === "claude-code";

export class SessionUsageState {
  readonly context = new ContextMeter();
  readonly restingCache = new RestingCache(event => { if (event.type === "usage") this.observe(event); });
  last?: Usage;
  lastMainUsage?: SessionUsageRecord;
  private lastCacheUsage?: SessionUsageRecord;
  missing = 0;
  incomplete = false;
  unsaved = false;
  private readonly seen = new Set<string>();
  private directory = "";
  private sessionId = "";
  constructor(readonly cost: CostTracker, readonly limits = new Map<string, PlanLimits>()) {}

  restore(directory: string, sessionId: string, oldestAssistantAt?: number): void {
    this.context.reset();
    this.lastMainUsage = undefined;
    this.lastCacheUsage = undefined;
    this.directory = directory; this.sessionId = sessionId;
    this.cost.reset(); this.seen.clear(); this.last = undefined; this.missing = 0; this.unsaved = false;
    const saved = readSessionUsage(directory, sessionId);
    this.incomplete = saved.incomplete || (oldestAssistantAt !== undefined &&
      (!saved.records.length || oldestAssistantAt < Math.min(...saved.records.map(r => r.at))));
    for (const record of saved.records) this.add(record);
  }

  private add(record: SessionUsageRecord): void {
    if (this.seen.has(record.id)) return;
    this.seen.add(record.id);
    if (record.sessionId === this.sessionId && (!record.purpose || record.purpose === "context")
      && record.at >= (this.lastCacheUsage?.at ?? 0)) this.lastCacheUsage = record;
    if (record.usage) {
      if (record.sessionId === this.sessionId && record.at >= (this.lastMainUsage?.at ?? 0)) this.lastMainUsage = record;
      this.last = record.usage;
      this.cost.record(record.model, record.usage, isSubscription(record.providerId));
    } else this.missing++;
    const previous = this.limits.get(record.providerId);
    if (record.limits && (!previous || record.limits.capturedAt >= previous.capturedAt)) this.limits.set(record.providerId, record.limits);
  }

  cacheHitRate(providerId: string, model: string): number | undefined {
    const record = this.lastCacheUsage;
    const fullModel = model.startsWith(providerId + "/") ? model : providerId + "/" + model;
    if (!record || record.providerId !== providerId || record.model !== fullModel) return undefined;
    const usage = record.usage;
    if (!usage || usage.cacheReadTokens === undefined && usage.cacheWriteTokens === undefined) return undefined;
    return (usage.cacheReadTokens ?? 0) / Math.max(1, usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0));
  }

  observe(event: Extract<AgentEvent, { type: "usage" }>): void {
    if (this.seen.has(event.record.id)) return;
    const own = event.record.sessionId === this.sessionId;
    const saved = own ? event.persisted : saveSessionUsage(this.directory, this.sessionId, event.record);
    this.unsaved ||= !saved;
    this.add(event.record);
  }
}
