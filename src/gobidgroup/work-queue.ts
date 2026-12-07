import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type WorkItemState = "ready" | "leased" | "done" | "blocked";

export interface WorkItem {
  readonly id: string;
  readonly title: string;
  readonly brief: string;
  readonly state: WorkItemState;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly owner?: string;
  readonly leaseUntil?: number;
  readonly after?: readonly string[];
  readonly source?: string;
  readonly evidence?: readonly string[];
  readonly reason?: string;
  readonly log?: readonly string[];
}

export interface QueueCounts {
  readonly ready: number;
  readonly leased: number;
  readonly done: number;
  readonly blocked: number;
  readonly total: number;
}

export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_LEASE_MS = 15 * 60_000;
const MAX_LOG = 12;

export interface NewWorkItem {
  readonly title: string;
  readonly brief: string;
  readonly after?: readonly string[];
  readonly source?: string;
  readonly maxAttempts?: number;
}


export function makeItem(id: string, input: NewWorkItem, now: number): WorkItem {
  const max = Number.isFinite(input.maxAttempts) && Number(input.maxAttempts) > 0
    ? Math.trunc(Number(input.maxAttempts))
    : DEFAULT_MAX_ATTEMPTS;
  return {
    id,
    title: oneLine(input.title, 120) || id,
    brief: String(input.brief || "").trim(),
    state: "ready",
    attempts: 0,
    maxAttempts: max,
    createdAt: now,
    updatedAt: now,
    ...(input.after?.length ? { after: [...input.after] } : {}),
    ...(input.source ? { source: oneLine(input.source, 60) } : {}),
    log: [`${stamp(now)} creato`],
  };
}

export function counts(items: readonly WorkItem[]): QueueCounts {
  const tally = { ready: 0, leased: 0, done: 0, blocked: 0 };
  for (const item of items) tally[item.state] += 1;
  return { ...tally, total: items.length };
}

export function claimable(items: readonly WorkItem[]): readonly WorkItem[] {
  const done = new Set(items.filter((item) => item.state === "done").map((item) => item.id));
  return items
    .filter((item) => item.state === "ready" && (item.after ?? []).every((dep) => done.has(dep)))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function expire(items: readonly WorkItem[], now: number): readonly WorkItem[] {
  return items.map((item) => {
    if (item.state !== "leased") return item;
    if (Number(item.leaseUntil ?? 0) > now) return item;
    const exhausted = item.attempts >= item.maxAttempts;
    return trim({
      ...item,
      state: exhausted ? "blocked" : "ready",
      updatedAt: now,
      ...(exhausted ? { reason: `nessun segno di vita dopo ${item.attempts} tentativi` } : {}),
      owner: undefined,
      leaseUntil: undefined,
      log: [...(item.log ?? []), `${stamp(now)} lease scaduto (${item.owner || "?"}) -> ${exhausted ? "blocked" : "ready"}`],
    });
  });
}

export function claim(
  items: readonly WorkItem[],
  owner: string,
  now: number,
  leaseMs: number,
): { readonly items: readonly WorkItem[]; readonly item: WorkItem | null } {
  const next = claimable(items)[0];
  if (!next) return { items, item: null };
  const claimed = trim({
    ...next,
    state: "leased" as const,
    owner: String(owner || "agente"),
    leaseUntil: now + Math.max(1_000, leaseMs),
    attempts: next.attempts + 1,
    updatedAt: now,
    log: [...(next.log ?? []), `${stamp(now)} rivendicato da ${owner} (tentativo ${next.attempts + 1}/${next.maxAttempts})`],
  });
  return { items: replace(items, claimed), item: claimed };
}

export function heartbeat(
  items: readonly WorkItem[],
  id: string,
  owner: string,
  now: number,
  leaseMs: number,
): readonly WorkItem[] {
  return items.map((item) => (
    item.id === id && item.state === "leased" && item.owner === owner
      ? { ...item, leaseUntil: now + Math.max(1_000, leaseMs), updatedAt: now }
      : item
  ));
}

export function complete(
  items: readonly WorkItem[],
  id: string,
  now: number,
  evidence: readonly string[] = [],
): readonly WorkItem[] {
  return items.map((item) => (item.id === id ? trim({
    ...item,
    state: "done" as const,
    owner: undefined,
    leaseUntil: undefined,
    updatedAt: now,
    ...(evidence.length ? { evidence: evidence.map((line) => oneLine(line, 200)) } : {}),
    log: [...(item.log ?? []), `${stamp(now)} concluso`],
  }) : item));
}

export function fail(
  items: readonly WorkItem[],
  id: string,
  now: number,
  reason: string,
): readonly WorkItem[] {
  return items.map((item) => {
    if (item.id !== id) return item;
    const exhausted = item.attempts >= item.maxAttempts;
    return trim({
      ...item,
      state: exhausted ? "blocked" : "ready",
      owner: undefined,
      leaseUntil: undefined,
      updatedAt: now,
      reason: oneLine(reason, 400),
      log: [...(item.log ?? []), `${stamp(now)} fallito: ${oneLine(reason, 120)} -> ${exhausted ? "blocked" : "ready"}`],
    });
  });
}

export function formatQueue(items: readonly WorkItem[]): string {
  if (!items.length) return "coda vuota";
  const tally = counts(items);
  const head = `${tally.total} item · ${tally.ready} pronti · ${tally.leased} in corso · ${tally.done} conclusi · ${tally.blocked} bloccati`;
  const rows = items.map((item) => {
    const extra = item.state === "leased" ? `:${item.owner}` : "";
    const why = item.state !== "done" && item.reason ? ` — ${oneLine(item.reason, 90)}` : "";
    const deps = item.after?.length ? ` dopo ${item.after.join(",")}` : "";
    return `${item.id} [${item.state}${extra}] ${item.title}${deps} · tentativi ${item.attempts}/${item.maxAttempts}${why}`;
  });
  return [head, ...rows].join("\n");
}


interface QueueFile {
  readonly version: 1;
  readonly nextSeq: number;
  readonly items: readonly WorkItem[];
}

const EMPTY: QueueFile = { version: 1, nextSeq: 1, items: [] };

export class WorkQueue {
  private data: QueueFile;

  private constructor(private readonly file: string) {
    this.data = this.read();
  }

  static open(sessionDir: string, scope = "default"): WorkQueue {
    const dir = join(sessionDir, "work-queue");
    return new WorkQueue(join(dir, `${sanitize(scope)}.json`));
  }

  items(): readonly WorkItem[] {
    return this.data.items;
  }

  counts(): QueueCounts {
    return counts(this.data.items);
  }

  add(input: NewWorkItem, now = Date.now()): WorkItem {
    const id = `w${this.data.nextSeq}`;
    const item = makeItem(id, input, now);
    this.write({ version: 1, nextSeq: this.data.nextSeq + 1, items: [...this.data.items, item] });
    return item;
  }

  claim(owner: string, leaseMs = DEFAULT_LEASE_MS, now = Date.now()): WorkItem | null {
    const recovered = expire(this.data.items, now);
    const outcome = claim(recovered, owner, now, leaseMs);
    this.write({ ...this.data, items: outcome.items });
    return outcome.item;
  }

  sweep(now = Date.now()): QueueCounts {
    this.write({ ...this.data, items: expire(this.data.items, now) });
    return this.counts();
  }

  heartbeat(id: string, owner: string, leaseMs = DEFAULT_LEASE_MS, now = Date.now()): void {
    this.write({ ...this.data, items: heartbeat(this.data.items, id, owner, now, leaseMs) });
  }

  complete(id: string, evidence: readonly string[] = [], now = Date.now()): void {
    this.write({ ...this.data, items: complete(this.data.items, id, now, evidence) });
  }

  fail(id: string, reason: string, now = Date.now()): void {
    this.write({ ...this.data, items: fail(this.data.items, id, now, reason) });
  }

  private read(): QueueFile {
    try {
      if (!existsSync(this.file)) return EMPTY;
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as Partial<QueueFile>;
      if (!parsed || !Array.isArray(parsed.items)) return EMPTY;
      const seq = Number(parsed.nextSeq);
      return {
        version: 1,
        nextSeq: Number.isFinite(seq) && seq > 0 ? Math.trunc(seq) : parsed.items.length + 1,
        items: parsed.items as readonly WorkItem[],
      };
    } catch {
      return EMPTY;
    }
  }

  private write(next: QueueFile): void {
    this.data = next;
    try {
      mkdirSync(join(this.file, ".."), { recursive: true });
      const tmp = `${this.file}.tmp-${process.pid}`;
      writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
      renameSync(tmp, this.file);
    } catch {
    }
  }
}


function replace(items: readonly WorkItem[], item: WorkItem): readonly WorkItem[] {
  return items.map((current) => (current.id === item.id ? item : current));
}

function trim(item: WorkItem): WorkItem {
  const out: Record<string, unknown> = { ...item };
  for (const key of ["owner", "leaseUntil", "reason", "evidence"]) {
    if (out[key] === undefined) delete out[key];
  }
  if (Array.isArray(out["log"])) out["log"] = (out["log"] as string[]).slice(-MAX_LOG);
  return out as unknown as WorkItem;
}

function oneLine(value: string, max: number): string {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function stamp(now: number): string {
  return new Date(now).toISOString().slice(0, 19).replace("T", " ");
}

function sanitize(value: string): string {
  return String(value || "default").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
}
