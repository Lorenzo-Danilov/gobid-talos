export type CollapsibleState = "open" | "closed";

export type ContentSource = string | (() => string);

export interface CollapsibleOptions {
  readonly summary: string;
  readonly content: ContentSource;
  readonly open?: boolean;
  readonly onCleanup?: (id: string) => void;
}

export interface Collapsible {
  readonly id: string;
  summary: string;
  state: CollapsibleState;
  readonly createdAt: number;
  readonly source: ContentSource;
  materialized: string | null;
  readonly onCleanup?: (id: string) => void;
}

export class CollapsibleRegistry {
  private readonly items = new Map<string, Collapsible>();
  private readonly order: string[] = [];
  private seq = 0;
  private readonly changeCbs = new Set<() => void>();

  register(opts: CollapsibleOptions): string {
    this.seq += 1;
    const id = `co${this.seq}`;
    const open = opts.open === true;
    const item: Collapsible = {
      id,
      summary: opts.summary,
      state: open ? "open" : "closed",
      createdAt: Date.now(),
      source: opts.content,
      materialized: open ? resolveSource(opts.content) : null,
      onCleanup: opts.onCleanup,
    };
    this.items.set(id, item);
    this.order.push(id);
    this.emitChange();
    return id;
  }

  get(id: string): Collapsible | undefined { return this.items.get(id); }

  list(): readonly Collapsible[] {
    return this.order.map((id) => this.items.get(id)).filter((x): x is Collapsible => Boolean(x));
  }

  isOpen(id: string): boolean { return this.items.get(id)?.state === "open"; }

  render(id: string): string {
    const it = this.items.get(id);
    if (!it) return "";
    if (it.state === "closed") return it.summary;
    if (it.materialized === null) it.materialized = resolveSource(it.source);
    return it.materialized;
  }

  open(id: string): boolean {
    const it = this.items.get(id);
    if (!it || it.state === "open") return false;
    it.state = "open";
    it.materialized = resolveSource(it.source);
    this.emitChange();
    return true;
  }

  close(id: string): boolean {
    const it = this.items.get(id);
    if (!it || it.state === "closed") return false;
    it.state = "closed";
    it.materialized = null;
    this.emitChange();
    it.onCleanup?.(it.id);
    return true;
  }

  toggle(id: string): CollapsibleState | null {
    const it = this.items.get(id);
    if (!it) return null;
    if (it.state === "open") { this.close(id); return "closed"; }
    this.open(id);
    return "open";
  }

  updateSummary(id: string, summary: string): boolean {
    const it = this.items.get(id);
    if (!it) return false;
    it.summary = summary;
    this.emitChange();
    return true;
  }

  remove(id: string): boolean {
    const it = this.items.get(id);
    if (!it) return false;
    if (it.state === "open") {
      it.state = "closed";
      it.materialized = null;
      it.onCleanup?.(it.id);
    }
    this.items.delete(id);
    const i = this.order.indexOf(id);
    if (i >= 0) this.order.splice(i, 1);
    this.emitChange();
    return true;
  }

  closeAll(): number {
    let n = 0;
    for (const id of this.order) if (this.close(id)) n += 1;
    return n;
  }

  size(): number { return this.items.size; }

  onChange(cb: () => void): () => void { this.changeCbs.add(cb); return () => this.changeCbs.delete(cb); }

  private emitChange(): void { for (const cb of this.changeCbs) cb(); }
}

function resolveSource(src: ContentSource): string {
  return typeof src === "function" ? src() : src;
}

export const collapsibleRegistry = new CollapsibleRegistry();
