import { createHash } from "node:crypto";
import type { CompletionRequest, Message } from "./types.js";

const jsonHash = (value: unknown): string => createHash("sha256").update(JSON.stringify(value) ?? "").digest("hex");
interface Snapshot {
  provider: string; model: string; effort: string; system: string; tools: string; context: string;
  history: readonly string[];
  at: number;
}

export interface CacheAuditResult {
  readonly baseline: boolean;
  readonly changed: readonly ("provider" | "model" | "effort" | "system" | "tools")[];
  readonly historyPrefixIntact?: boolean;
  readonly firstChangedMessage?: number;
  readonly idleMs?: number;
}

const CAUSE_LABELS = {
  provider: ["provider cambiato", "provider changed"],
  model: ["modello cambiato", "model changed"],
  effort: ["effort cambiato", "effort changed"],
  system: ["istruzioni di sistema cambiate", "system prompt changed"],
  tools: ["strumenti cambiati", "tools changed"],
} as const;

export function cacheMissCause(audit: CacheAuditResult, ttlMs = 3_600_000, english = false): string | undefined {
  if (audit.baseline) return undefined;
  const pick = (pair: readonly [string, string]) => english ? pair[1] : pair[0];
  const causes: string[] = audit.changed.map(field => pick(CAUSE_LABELS[field]));
  if (audit.historyPrefixIntact === false) causes.push(english
    ? `history rewritten from message ${(audit.firstChangedMessage ?? 0) + 1}`
    : `cronologia riscritta dal messaggio ${(audit.firstChangedMessage ?? 0) + 1}`);
  if (audit.idleMs !== undefined && audit.idleMs > ttlMs) causes.push(english
    ? `idle ${Math.round(audit.idleMs / 60_000)} min, past the cache lifetime`
    : `inattività di ${Math.round(audit.idleMs / 60_000)} min, oltre la durata della cache`);
  return causes.length ? causes.join(", ") : undefined;
}

export class CachePrefixAudit {
  private readonly previous = new Map<string, Snapshot>();
  private readonly results = new Map<string, CacheAuditResult>();
  private readonly messageHashes = new WeakMap<Message, string>();
  constructor(private readonly maxSessions = 32, private readonly now: () => number = Date.now) {}
  last(session: string): CacheAuditResult | undefined {
    return this.results.get(session + "\ncontext");
  }
  private messageHash(message: Message, promptBlocks?: unknown): string {
    const { role, content, nativeContent } = message;
    if (promptBlocks !== undefined) return jsonHash({ role, content, nativeContent, promptBlocks });
    const known = this.messageHashes.get(message);
    if (known) return known;
    const hash = jsonHash({ role, content, nativeContent });
    this.messageHashes.set(message, hash);
    return hash;
  }
  observe(session: string, provider: string, request: CompletionRequest) {
    const key = session + "\n" + (request.usagePurpose ?? "context");
    const next: Snapshot = {
      provider, model: request.model, effort: request.effort ?? "",
      system: jsonHash([request.system, request.cacheBlocks?.system]), tools: jsonHash(request.tools),
      context: jsonHash(request.turnContext ?? ""),
      history: request.messages.map((message, index) => this.messageHash(message,
        index === request.messages.length - 1 ? request.cacheBlocks?.prompt : undefined)),
      at: this.now(),
    };
    const previous = this.previous.get(key);
    let common = 0;
    if (previous) while (common < previous.history.length && common < next.history.length
      && previous.history[common] === next.history[common]) common++;
    const changed = previous ? (["provider", "model", "effort", "system", "tools"] as const)
      .filter(field => previous[field] !== next[field]) : [];
    const historyPrefixIntact = previous ? common === previous.history.length : undefined;
    this.previous.delete(key); this.previous.set(key, next);
    while (this.previous.size > this.maxSessions) this.previous.delete(this.previous.keys().next().value!);
    const idleMs = previous ? Math.max(0, next.at - previous.at) : undefined;
    this.results.delete(key);
    this.results.set(key, { baseline: !previous, changed, ...(previous ? { historyPrefixIntact, idleMs,
      ...(historyPrefixIntact ? {} : { firstChangedMessage: common }) } : {}) });
    while (this.results.size > this.maxSessions) this.results.delete(this.results.keys().next().value!);
    return { baseline: !previous, purpose: request.usagePurpose ?? "context", changed, ...(idleMs !== undefined ? { idleMs } : {}),
      systemHash: next.system, toolsHash: next.tools, contextHash: next.context,
      historyHash: jsonHash(next.history), messages: next.history.length,
      ...(previous ? { previousMessages: previous.history.length, commonMessages: common, historyPrefixIntact,
        ...(historyPrefixIntact ? {} : { firstChangedMessage: common }), contextChanged: previous.context !== next.context } : {}) };
  }
}
export const cachePrefixAudit = new CachePrefixAudit();
