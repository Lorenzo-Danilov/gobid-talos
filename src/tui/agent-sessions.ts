import {GenerationProgressTracker,type GenerationProgress} from "./generation-progress.js";
import type { ContextLedger } from "../core/context-ledger.js";
import { addSpend, agentCost, type AgentCost, type ModelSpend } from "./agent-cost.js";
import type { EstimateCostFn } from "./cost-tracker.js";
import { WorkerTranscripts } from "./worker-transcripts.js";
import type { AgentEvent, CompactionReason, Usage } from "../core/types.js";
import type { SessionUsageRecord } from "../core/session-usage.js";
import { tr } from "./i18n.js";
import { callActivity } from "./live-activity.js";
import { runtimeError } from "./runtime-error.js";
import { oneLine, plainText } from "./terminal-text.js";

export interface AgentSession {
  readonly chat?: boolean;
  readonly generation?: GenerationProgress | null;
  readonly kingdomId?: string;
  readonly context?: ContextLedger;
  readonly compacting?: boolean;
  readonly compactingAt?: number;
  readonly compactingReason?: CompactionReason;
  readonly notice?: string;
  readonly id: string;
  readonly actor: string;
  readonly goal: string;
  readonly activity: string;
  readonly live: boolean;
  readonly running: boolean;
  readonly startedAt?: number;
  readonly elapsedMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly usageKnown: boolean;
  readonly usageMissing: boolean;
  readonly cost?: AgentCost;
  readonly transcript: readonly string[];
}

interface Totals { readonly input: number; readonly output: number }
interface StoredSession extends Omit<AgentSession, "inputTokens" | "outputTokens" | "usageKnown" | "elapsedMs" | "cost"> {
  readonly spend: readonly ModelSpend[];
  readonly elapsedMs: number;
  readonly ledger: Totals;
  readonly fallback: Totals;
  readonly ledgerSeen: boolean;
  readonly usageKnown: boolean;
  readonly streaming: string;
}
const EMPTY: Totals = { input: 0, output: 0 };
const MAIN = "main";
const MAX_TEXT = 64_000;
const count = (n: number | undefined): number => Number.isFinite(n) && n! >= 0 ? n! : 0;
const usageTotals = (u: Usage): Totals => ({ input: count(u.inputTokens) + count(u.cacheReadTokens) + count(u.cacheWriteTokens), output: count(u.outputTokens) });
const add = (a: Totals, b: Totals): Totals => ({ input: a.input + b.input, output: a.output + b.output });

function fresh(id: string, actor: string, goal = ""): StoredSession {
  return { id, actor, goal, activity: "", live: true, running: false, elapsedMs: 0,
    ledger: EMPTY, fallback: EMPTY, ledgerSeen: false, usageKnown: false, usageMissing: false,
    spend: [], streaming: "", transcript: [] };
}

export class AgentSessions {
  readonly conversations = new WorkerTranscripts();
  private readonly generations = new Map<string,GenerationProgressTracker>();
  private sessions = new Map<string, StoredSession>([[MAIN, fresh(MAIN, MAIN)]]);
  private actors = new Map<string, string>();
  private seenUsage = new Set<string>();
  private deleted = new Set<string>();
  private viewed: string | undefined;
  private listeners = new Set<() => void>();
  private messageListeners = new Set<(id: string, messageId: string) => void>();
  private estimate: EstimateCostFn = () => ({ inputCost: 0, outputCost: 0, totalCost: 0, known: false });
  priceWith(estimate: EstimateCostFn): void { this.estimate = estimate; }
  onMessage(listener: (id: string, messageId: string) => void): () => void {
    this.messageListeners.add(listener); return () => { this.messageListeners.delete(listener); };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  view(id: string): void {
    this.viewed = id;
    for (const [sessionId, tracker] of this.generations) tracker.setParseArguments(this.parsesArguments(sessionId));
  }
  private parsesArguments(id: string): boolean { return id === MAIN || this.viewed === undefined || id === this.viewed; }
  private changed(): void { for (const listener of this.listeners) try { listener(); } catch { } }

  reset(): void {
    this.generations.clear();
    this.conversations.reset();
    this.sessions = new Map([[MAIN, fresh(MAIN, MAIN)]]);
    this.actors.clear();
    this.seenUsage.clear();
    this.deleted.clear();
    this.viewed = this.viewed === undefined ? undefined : MAIN;
    this.changed();
  }

  restoreMain(history: { records: readonly SessionUsageRecord[]; incomplete: boolean }): void {
    for (const record of history.records) {
      if (!record.actor) this.record({ type: "usage", record, persisted: true });
    }
    if (history.incomplete) this.sessions.set(MAIN, { ...this.sessions.get(MAIN)!, usageMissing: true });
    this.changed();
  }

  list(now = Date.now()): readonly AgentSession[] {
    return [...this.sessions.values()].filter(s => s.live).map(s => this.snapshot(s, now));
  }
  get(id: string, now = Date.now()): AgentSession | undefined {
    const s = this.sessions.get(id);
    return s ? this.snapshot(s, now) : undefined;
  }
  get hasAgents(): boolean { return [...this.sessions.values()].some(s => s.id !== MAIN && s.live); }

  private snapshot(s: StoredSession, now: number): AgentSession {
    const usage = s.ledgerSeen ? s.ledger : s.fallback;
    return { chat: s.chat, generation: s.generation, kingdomId: s.kingdomId, context: s.context, compacting: s.compacting, compactingAt: s.compactingAt, compactingReason: s.compactingReason, notice: s.notice, id: s.id, actor: s.actor, goal: s.goal, activity: s.activity, live: s.live, running: s.running,
      startedAt: s.startedAt, elapsedMs: s.elapsedMs + (s.startedAt === undefined ? 0 : Math.max(0, now - s.startedAt)),
      inputTokens: usage.input, outputTokens: usage.output, usageKnown: s.usageKnown, usageMissing: s.usageMissing, cost: s.id === MAIN ? undefined : agentCost(s.spend, this.estimate),
      transcript: s.streaming ? [...s.transcript, s.streaming] : s.transcript };
  }

  delete(id: string): boolean {
    if (id === MAIN || !this.sessions.has(id)) return false;
    this.deleted.add(id);
    this.sessions.delete(id);this.generations.delete(id);
    this.conversations.delete(id);
    for (const [actor, sessionId] of this.actors) if (sessionId === id) this.actors.delete(actor);
    this.changed();
    return true;
  }

  openChat(id: string, title: string): void {
    if (id === MAIN) return;
    this.deleted.delete(id);
    const current = this.sessions.get(id) ?? fresh(id, title, title);
    this.sessions.set(id, { ...current, actor: title || current.actor, goal: title || current.goal, live: true, chat: true });
    this.actors.set(id, id);
    this.changed();
  }

  settleChat(id: string, at = Date.now()): void {
    if (!this.sessions.get(id)?.chat) return;
    this.stop(id, at, false);
    this.changed();
  }

  notify(id: string, notice: string): void {
    const session = this.sessions.get(id);
    if (session) { this.sessions.set(id, { ...session, notice }); this.changed(); }
  }

  begin(goal: string, at = Date.now()): void {
    const s = this.sessions.get(MAIN)!;
    this.sessions.set(MAIN, { ...s, goal, startedAt: s.startedAt ?? at, running: true,
      activity: tr("Avvio", "Starting") });
    this.changed();
  }
  finish(at = Date.now()): void {
    this.stop(MAIN, at, false);
    this.changed();
  }

  private stop(id: string, at: number, despawn: boolean): void {
    const s = this.sessions.get(id);
    if (!s) return;
    this.generations.delete(id);
    this.sessions.set(id, { ...s, generation: null, live: !despawn, running: false, startedAt: undefined,
      elapsedMs: s.elapsedMs + (s.startedAt === undefined ? 0 : Math.max(0, at - s.startedAt)),
      activity: tr("Concluso", "Finished") });
  }

  private log(s: StoredSession, text: string, stream = false): StoredSession {
    if (s.id === MAIN) return s;
    const clean = plainText(text).slice(0, 12_000);
    if (stream) return { ...s, streaming: (s.streaming + clean).slice(-12_000) };
    const transcript = [...s.transcript, ...(s.streaming ? [s.streaming] : []), clean];
    let size = transcript.reduce((total, item) => total + item.length, 0);
    while (transcript.length > 100 || size > MAX_TEXT) size -= transcript.shift()!.length;
    return { ...s, streaming: "", transcript };
  }

  activityOf(actor: string): string | undefined {
    return [...this.list()].reverse().find(session => session.actor === actor && session.live)?.activity || undefined;
  }

  record(event: AgentEvent, at = Date.now(), actor = "Talos"): void {
    if (event.type === "kingdom" && event.phase === "session") {
      if (this.deleted.has(event.sessionId)) return;
      if (event.state === "despawned") this.conversations.delete(event.sessionId);
      if (event.state === "spawned") {
        if (!this.sessions.has(event.sessionId)) {
          this.sessions.set(event.sessionId, { ...fresh(event.sessionId, event.slug, event.goal),
            kingdomId: event.kingdomId, startedAt: event.at, running: true, activity: tr("Avvio", "Starting") });
        }
        this.actors.set(event.slug, event.sessionId);
        const session = this.sessions.get(event.sessionId)!;
        this.sessions.set(event.sessionId, { ...session, live: true, running: true, startedAt: session.startedAt ?? event.at });
      } else this.stop(event.sessionId, event.at, event.state === "despawned");
      const completed = [...this.sessions.values()].filter(s => !s.live);
      for (const s of completed.slice(0, Math.max(0, completed.length - 32))) {
        this.sessions.delete(s.id);this.generations.delete(s.id);
        this.conversations.delete(s.id);
      }
      this.changed();
      return;
    }

    let id = actor === "Talos" ? MAIN : this.actors.get(actor);
    if (event.type === "usage") {
      if (this.deleted.has(event.record.sessionId)) return;
      id = this.sessions.has(event.record.sessionId) ? event.record.sessionId
        : event.record.actor ? this.actors.get(event.record.actor) : id;
    } else if (event.type === "kingdom") {
      if ("slug" in event) id = this.actors.get(event.slug);
      else if (event.phase === "message") id = this.actors.get(event.from);
      else return;
    }
    if (!id) return;
    let s = this.sessions.get(id);
    if (!s) return;
    const ended = id !== MAIN && !s.live ? s : undefined;
    if (ended && event.type === "turn_start") return;
    let tracker=ended?undefined:this.generations.get(id);if(!tracker&&!ended){tracker=new GenerationProgressTracker({parseArguments:this.parsesArguments(id)});this.generations.set(id,tracker);}
    const progress=tracker?.observe(event);if(progress!==undefined)s={...s,generation:progress};
    if (event.type === "usage") {
      if (this.seenUsage.has(event.record.id)) return;
      this.seenUsage.add(event.record.id);
      s = { ...s, ledgerSeen: s.ledgerSeen || !!event.record.usage, ledger: event.record.usage ? add(s.ledger, usageTotals(event.record.usage)) : s.ledger,
        spend: addSpend(s.spend, event.record), usageKnown: s.usageKnown || !!event.record.usage, usageMissing: s.usageMissing || !event.record.usage };
    } else if (event.type === "turn_end") {
      s = { ...s, fallback: event.usage ? add(s.fallback, usageTotals(event.usage)) : s.fallback,
        usageKnown: s.usageKnown || !!event.usage };
    } else if (event.type === "context_window") s = { ...s, context: event.ledger };
    else if (event.type === "compacting") s = { ...s, compacting: true, compactingAt: at, compactingReason: event.reason };
    else if (event.type === "compaction_end") s = { ...s, compacting: false };
    else if (event.type === "compacted") s = { ...s, compacting: false,
      context: s.context ? { ...s.context, tokens: event.tokensAfter, fraction: event.tokensAfter / s.context.window, pressure: event.tokensAfter / s.context.compactAt } : undefined };
    else if (event.type === "status") s = { ...s, activity: oneLine(event.label) };
    else if (event.type === "turn_start") s = { ...s, running: true, live: true,
      startedAt: s.startedAt ?? at, notice: undefined, activity: tr("Elaborazione", "Thinking") };
    else if (event.type === "tool_delta") { }
    else if (event.type === "reasoning") s = { ...s, activity: tr("Elaborazione", "Thinking") };
    else if (event.type === "text") s = { ...this.log(s, event.delta, true), activity: tr("Risposta in corso", "Writing") };
    else if (event.type === "tool_call") {
      const args = event.call.input;
      const target = String(args["path"] ?? args["command"] ?? args["pattern"] ?? args["query"] ?? "");
      const activity = callActivity(event.call);
      s = { ...this.log(s, `${event.call.name}\n${target}`), activity };
    } else if (event.type === "tool_result") s = this.log(s, event.result.output);
    else if (event.type === "user_message") s = this.log(s, event.text);
    else if (event.type === "error") s = { ...this.log(s, runtimeError(event.message)), activity: oneLine(runtimeError(event.message)) };
    else if (event.type === "done") s = { ...s, compacting: false, activity: tr("Concluso", "Finished") };
    else if (event.type === "kingdom") {
      if (event.phase === "usage") s = { ...s, fallback: { input: count(event.inputTokens), output: count(event.outputTokens) }, usageKnown: true };
      else if (event.phase === "tool") {
        const activity = `${event.tool} ${oneLine(event.command ?? event.args ?? "")}`.trim();
        s = event.state === "start" ? { ...this.log(s, `${event.tool}\n${event.command ?? event.args ?? ""}`), activity }
          : this.log(s, event.output ?? event.state);
      } else if (event.phase === "vassal") s = { ...s,
        activity: oneLine(event.label ?? (event.state === "done" ? tr("Concluso", "Finished") : tr("Elaborazione", "Thinking"))) };
      else if (event.phase === "say" || event.phase === "note" || event.phase === "inbox" || event.phase === "message") s = this.log(s, event.text);
      else return;
    } else return;
    if (id !== MAIN && s.live) {
      this.conversations.record(id, event, at);
      if (event.type === "user_message") {
        s = { ...s, notice: tr("Messaggio preso in carico", "Message received") };
        for (const listener of this.messageListeners) listener(id, event.id);
      }
    }
    if (ended) s = { ...s, activity: ended.activity };
    if(s.generation?.active&&s.generation.activity)s={...s,activity:s.generation.activity};
    this.sessions.set(id, s);
    this.changed();
  }
}
