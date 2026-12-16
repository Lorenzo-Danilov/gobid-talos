import type { AgentEvent } from "../core/types.js";
import { TranscriptStore } from "./transcript-store.js";

export interface TranscriptBuffer {
  write(text: string): void;
  logLength(): number;
  setLogLine(index: number, text: string): void;
  getLogLine(index: number): string | undefined;
}
export interface TranscriptSink {
  (event: AgentEvent): void;
  preview?(): string;
}
export type WorkerSinkFactory = (buffer: TranscriptBuffer, width: number) => TranscriptSink;
export interface TranscriptLayout {
  readonly length: number;
  slice(start: number, end: number): readonly string[];
}
interface Rendered {
  readonly width: number;
  readonly rows: TranscriptStore<string>;
  readonly sink: TranscriptSink;
  consumed: number;
  preview: readonly string[];
  visible?: readonly string[];
  layout: TranscriptLayout;
}

export class WorkerTranscripts {
  private readonly events = new Map<string, TranscriptStore<AgentEvent>>();
  private readonly rendered = new Map<string, Rendered>();
  private readonly preludes = new Map<string, (width: number) => string>();
  private factory?: WorkerSinkFactory;
  private revision?: () => unknown;
  private renderedRevision?: unknown;

  invalidate(): void {
    for (const view of this.rendered.values()) view.rows.clear();
    this.rendered.clear();
  }
  configure(factory: WorkerSinkFactory, revision?: () => unknown): void {
    this.invalidate(); this.factory = factory; this.revision = revision; this.renderedRevision = revision?.();
  }
  reset(): void {
    this.invalidate();
    for (const events of this.events.values()) events.clear();
    this.events.clear();
  }
  prelude(id: string, render: ((width: number) => string) | undefined): void {
    if (render) this.preludes.set(id, render); else this.preludes.delete(id);
    this.rendered.get(id)?.rows.clear(); this.rendered.delete(id);
  }
  delete(id: string): void {
    this.preludes.delete(id);
    this.events.get(id)?.clear(); this.events.delete(id);
    this.rendered.get(id)?.rows.clear(); this.rendered.delete(id);
  }
  record(id: string, event: AgentEvent): void {
    if (!this.events.has(id)) this.events.set(id, new TranscriptStore());
    this.events.get(id)!.push(event);
  }
  layout(id: string, width: number): TranscriptLayout | undefined { return this.render(id, width)?.layout; }
  lines(id: string, width: number): readonly string[] | undefined {
    const view = this.render(id, width);
    if (!view) return undefined;
    return view.visible ??= view.layout.slice(0, view.layout.length);
  }
  private render(id: string, width: number): Rendered | undefined {
    if (!this.factory) return undefined;
    const revision = this.revision?.();
    if (revision !== this.renderedRevision) { this.invalidate(); this.renderedRevision = revision; }
    const events = this.events.get(id);
    let view = this.rendered.get(id);
    if (!view || view.width !== width) {
      view?.rows.clear();
      const rows = new TranscriptStore<string>();
      const sink = this.factory({
        write: text => { for (const line of text.replace(/\n+$/, "").split("\n")) rows.push(line); },
        logLength: () => rows.length,
        setLogLine: (index, text) => rows.set(index, text),
        getLogLine: index => rows.get(index),
      }, width);
      const prelude = this.preludes.get(id)?.(width) ?? "";
      if (prelude) for (const line of prelude.replace(/\n+$/, "").split("\n")) rows.push(line);
      view = { width, rows, sink, consumed: 0, preview: [], layout: { length: 0, slice: () => [] } };
      view.consumed = -1;
    }
    if (view.consumed !== (events?.length ?? 0)) {
      view.consumed = Math.max(0, view.consumed);
      if (events) for (const event of events.from(view.consumed)) view.sink(event);
      view.consumed = events?.length ?? 0;
      const preview = view.sink.preview?.() ?? "";
      view.preview = preview ? preview.replace(/\n+$/, "").split("\n") : [];
      const { rows } = view, pending = view.preview;
      view.layout = { length: rows.length + pending.length, slice: (start, end) => [
        ...rows.slice(start, Math.min(end, rows.length)),
        ...pending.slice(Math.max(0, start - rows.length), Math.max(0, end - rows.length)),
      ] };
      view.visible = undefined;
    }
    this.rendered.delete(id); this.rendered.set(id, view);
    if (this.rendered.size > 8) {
      const oldest = this.rendered.keys().next().value!;
      this.rendered.get(oldest)!.rows.clear(); this.rendered.delete(oldest);
    }
    return view;
  }
}
