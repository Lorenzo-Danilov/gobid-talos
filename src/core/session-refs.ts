export interface SessionRef {
  readonly id: string;
  readonly index: number;
  readonly path: string;
  readonly kind: string;
}

const DEFAULT_KIND = "img";

export function refLabel(kind: string, index: number): string {
  return `${kind} #${index}`;
}

export function parseRefLabel(label: string): { kind: string; index: number } | null {
  const m = /^(\w[\w-]*)\s*#(\d+)$/.exec(label.trim());
  if (!m) return null;
  const index = Number.parseInt(m[2]!, 10);
  if (!Number.isFinite(index) || index < 1) return null;
  return { kind: m[1]!, index };
}

export class SessionRefManager {
  private readonly byPath = new Map<string, SessionRef>();
  private readonly byId = new Map<string, SessionRef>();
  private readonly counters = new Map<string, number>();

  register(path: string, kind: string = DEFAULT_KIND): SessionRef {
    const key = dedupKey(kind, path);
    const existing = this.byPath.get(key);
    if (existing) return existing;

    const index = (this.counters.get(kind) ?? 0) + 1;
    this.counters.set(kind, index);
    const ref: SessionRef = {
      id: refLabel(kind, index),
      index,
      path,
      kind,
    };
    this.byPath.set(key, ref);
    this.byId.set(ref.id, ref);
    return ref;
  }

  resolve(id: string): SessionRef | undefined {
    return this.byId.get(id.trim());
  }

  resolvePath(id: string): string | undefined {
    return this.byId.get(id.trim())?.path;
  }

  lookup(path: string, kind: string = DEFAULT_KIND): SessionRef | undefined {
    return this.byPath.get(dedupKey(kind, path));
  }

  has(id: string): boolean {
    return this.byId.has(id.trim());
  }

  get size(): number {
    return this.byId.size;
  }

  list(): readonly SessionRef[] {
    return [...this.byId.values()].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
      return a.index - b.index;
    });
  }

  expand(text: string): string {
    return text.replace(/(\w[\w-]*)\s*#(\d+)/g, (whole) => {
      const ref = this.byId.get(normalizeLabel(whole));
      return ref ? ref.path : whole;
    });
  }

  reset(): void {
    this.byPath.clear();
    this.byId.clear();
    this.counters.clear();
  }

  toJSON(): readonly SessionRef[] {
    return this.list();
  }

  static fromJSON(refs: readonly SessionRef[]): SessionRefManager {
    const mgr = new SessionRefManager();
    for (const ref of refs) {
      const key = dedupKey(ref.kind, ref.path);
      mgr.byPath.set(key, ref);
      mgr.byId.set(ref.id, ref);
      const cur = mgr.counters.get(ref.kind) ?? 0;
      if (ref.index > cur) mgr.counters.set(ref.kind, ref.index);
    }
    return mgr;
  }
}

function dedupKey(kind: string, path: string): string {
  return `${kind}\u0000${path}`;
}

function normalizeLabel(raw: string): string {
  const parsed = parseRefLabel(raw);
  return parsed ? refLabel(parsed.kind, parsed.index) : raw.trim();
}
