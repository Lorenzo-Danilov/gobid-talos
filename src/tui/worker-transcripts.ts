import type { AgentEvent, Message } from "../core/types.js";
import type { TranscriptControl } from "./repl.js";
import { TranscriptStore } from "./transcript-store.js";

export interface TranscriptSink {
  (event: AgentEvent): void;
  preview?(): string;
  close?(): void;
}
export type SessionSinkFactory = (control: TranscriptControl, width: number, now: () => number) => TranscriptSink;
export interface SessionPrelude {
  readonly history: readonly Message[];
  render(control: TranscriptControl, width: number): void;
}
export interface TimedEvent { readonly at: number; readonly event: AgentEvent }

export class WorkerTranscripts {
  private readonly events = new Map<string, TranscriptStore<TimedEvent>>();
  private readonly preludes = new Map<string, SessionPrelude>();
  private factory?: SessionSinkFactory;
  private revision?: () => unknown;
  private seenRevision?: unknown;
  private changes = 0;

  get epoch(): number {
    const revision = this.revision?.();
    if (revision !== this.seenRevision) { this.seenRevision = revision; this.changes++; }
    return this.changes;
  }
  configure(factory: SessionSinkFactory, revision?: () => unknown): void {
    this.factory = factory; this.revision = revision; this.seenRevision = revision?.(); this.changes++;
  }
  reset(): void {
    for (const events of this.events.values()) events.clear();
    this.events.clear(); this.changes++;
  }
  prelude(id: string, prelude: SessionPrelude): void { this.preludes.set(id, prelude); this.changes++; }
  clear(id: string): void { this.delete(id); this.changes++; }
  preludeOf(id: string): SessionPrelude | undefined { return this.preludes.get(id); }
  delete(id: string): void {
    this.preludes.delete(id);
    this.events.get(id)?.clear(); this.events.delete(id);
  }
  record(id: string, event: AgentEvent, at = Date.now()): void {
    if (!this.events.has(id)) this.events.set(id, new TranscriptStore());
    this.events.get(id)!.push({ at, event });
  }
  count(id: string): number { return this.events.get(id)?.length ?? 0; }
  from(id: string, start: number): Iterable<TimedEvent> { return this.events.get(id)?.from(start) ?? []; }
  sink(control: TranscriptControl, width: number, now: () => number): TranscriptSink | undefined { return this.factory?.(control, width, now); }
}
