type Listener = () => void;

export class ToolNotices {
  private readonly open = new Map<string, ReadonlyMap<string, string>>();
  private readonly listeners = new Set<Listener>();
  begin(callId: string): void { if (!this.open.has(callId)) this.open.set(callId, new Map()); }
  end(callId: string): void { const had = this.open.get(callId)?.size; this.open.delete(callId); if (had) this.emit(); }
  set(plugin: string, callId: string, text: string | undefined): void {
    const current = this.open.get(callId);
    if (!current) throw new Error("ui.notice: la tool call " + callId + " non e' aperta");
    const next = new Map(current);
    const clean = text === undefined ? "" : text.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 400);
    if (clean) next.set(plugin, clean); else next.delete(plugin);
    this.open.set(callId, next);
    this.emit();
  }
  lines(callId: string | undefined): readonly string[] { return callId ? [...(this.open.get(callId)?.values() ?? [])] : []; }
  subscribe(listener: Listener): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private emit(): void { for (const listener of this.listeners) listener(); }
}

export const toolNotices = new ToolNotices();
