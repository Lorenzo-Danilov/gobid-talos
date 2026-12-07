import { closeSync, existsSync, fstatSync, ftruncateSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import type { ContextCandidate } from "./context-candidate.js";
import { buildClusterIndex } from "./context-cluster-build.js";
import { ContextSearchIndex } from "./context-search-index.js";
import { fingerprint } from "./candidate-fingerprint.js";
import { tokenize } from "./lexical-search.js";
import { activeCandidates } from "./supersession-graph.js";
import { storageRetentionPolicy } from "../core/storage-retention.js";
import { FRAME_HEADER_BYTES, FrameKind, HEADER_BYTES, appendFrame, scanFrames, writeFileAtomic } from "./talosmem-format.js";
import { FileSource } from "./talosmem-source.js";
import { encodeKey, type ClusterMeta, type NodeInput } from "./talosmem-encode.js";
import { GraphMemory, type Op } from "./talosmem-model.js";
import { DeltaWriter, MENTION_WEIGHT, placementOrder } from "./talosmem-place.js";

export interface SyncResult {
  readonly frame: "key" | "delta" | "none";
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
  readonly pruned: number;
  readonly ms: number;
}

export interface TalosMemOptions {
  readonly days?: number;
  readonly maxBytes?: number;
  readonly ramBytes?: number;
  readonly now?: () => number;
}

const KEYFRAME_SHARE = 0.25;
const PRUNE_EVERY_MS = 3_600_000;
const DAY_MS = 86_400_000;
const DEFAULT_MAX_MB = 64;
const DEFAULT_RAM_MB = 90;
const KEY_OFFSET = HEADER_BYTES + FRAME_HEADER_BYTES;
const SIZE_TARGET = 0.8;

export function talosMemOptions(env: NodeJS.ProcessEnv = process.env): TalosMemOptions {
  const mb = (name: string, fallback: number) => { const value = Number(env[name]); return (Number.isFinite(value) && value > 0 ? value : fallback) * 1_048_576; };
  return { days: storageRetentionPolicy(env).days, maxBytes: mb("TALOS_MEMORY_CAPSULE_MAX_MB", DEFAULT_MAX_MB), ramBytes: mb("TALOS_MEMORY_RAM_MB", DEFAULT_RAM_MB) };
}

export function openTalosMem(path: string, opts: TalosMemOptions = {}): TalosMem | undefined {
  if (!acquireLock(`${path}.lock`)) return undefined;
  let fd: number | undefined;
  try {
    const now = opts.now ?? Date.now;
    const ram = opts.ramBytes ?? talosMemOptions().ramBytes!;
    fd = existsSync(path) ? openSync(path, "r+") : undefined;
    const scan = fd === undefined ? undefined : scanFrames(fd);
    if (!scan?.key) {
      if (fd !== undefined) closeSync(fd);
      writeFileAtomic(path, now(), encodeKey({ meta: { signature: "", horizon: 0, prunedAt: 0, createdAt: now() }, nodes: [], clusters: [], edges: [], pending: [], subjects: [] }));
      fd = openSync(path, "r+");
      return new TalosMem(path, new GraphMemory(new FileSource(fd, KEY_OFFSET, ram)), fd, fstatSync(fd).size, 0, opts);
    }
    const model = new GraphMemory(new FileSource(fd!, scan.key.offset, ram));
    let sinceKey = 0;
    for (const data of scan.deltas) {
      const delta = JSON.parse(data.toString("utf8")) as { ops: Op[]; changed: number };
      for (const op of delta.ops) model.apply(op);
      sinceKey += delta.changed;
    }
    if (scan.validBytes < scan.fileBytes) ftruncateSync(fd!, scan.validBytes);
    model.warm();
    return new TalosMem(path, model, fd!, scan.validBytes, sinceKey, opts);
  } catch (error) {
    if (fd !== undefined) try { closeSync(fd); } catch { }
    releaseLock(`${path}.lock`);
    throw error;
  }
}

export class TalosMem {
  private lastTokens = new Map<string, readonly string[]>();
  private readonly touches = new Map<string, number>();
  private readonly now: () => number;
  private readonly days: number;
  private readonly maxBytes: number;
  private readonly ramBytes: number;
  private closed = false;
  private checkedAt = 0;

  constructor(
    readonly path: string, public model: GraphMemory, private fd: number, private end: number,
    private sinceKey: number, opts: TalosMemOptions,
  ) {
    const defaults = talosMemOptions();
    this.now = opts.now ?? Date.now;
    this.days = opts.days ?? defaults.days!;
    this.maxBytes = opts.maxBytes ?? defaults.maxBytes!;
    this.ramBytes = opts.ramBytes ?? defaults.ramBytes!;
  }

  get bytes(): number { return this.end; }
  count(): number { return this.model.size; }
  signature(): string { return this.model.meta.signature; }

  touch(ids: Iterable<string>): void {
    const at = this.now();
    for (const id of ids) this.touches.set(id, at);
  }

  sync(pool: readonly ContextCandidate[], signature: string, index?: ContextSearchIndex): SyncResult {
    const started = performance.now();
    const model = this.model;
    const now = this.now();
    let pruneDue = this.end > this.maxBytes && now - model.meta.prunedAt > 60_000;
    if (!pruneDue && now - Math.max(model.meta.prunedAt, this.checkedAt) > PRUNE_EVERY_MS) { this.checkedAt = now; pruneDue = this.hasExpired(now); }
    if (!pruneDue && signature && signature === model.meta.signature) return result("none", 0, 0, 0, 0, started);
    const active = index ? index.candidates : activeCandidates(pool);
    const tokensOf = new Map<string, readonly string[]>();
    if (index) for (const doc of index.docs) tokensOf.set(doc.ref.id, doc.tokens);
    const horizon = model.meta.horizon;
    const added: ContextCandidate[] = [];
    const changed: ContextCandidate[] = [];
    const prints = new Map<string, string>();
    const present = new Set<string>();
    for (const candidate of active) {
      const n = model.nodeOf(candidate.id);
      if (n === undefined && !keep(candidate) && horizon > 0 && candidate.createdAt <= horizon) continue;
      present.add(candidate.id);
      const tokens = tokensOf.get(candidate.id);
      const print = n !== undefined && tokens && this.lastTokens.get(candidate.id) === tokens ? model.fingerprint(n) : fingerprint(candidate);
      prints.set(candidate.id, print);
      if (n === undefined) added.push(candidate);
      else if (model.fingerprint(n) !== print) changed.push(candidate);
    }
    this.lastTokens = tokensOf;
    const removed: string[] = [];
    for (let n = 0; n < model.indexSpace; n++) if (model.live(n) && !present.has(model.id(n))) removed.push(model.id(n));
    const touched = added.length + changed.length + removed.length;
    const budget = Math.max(32, active.length * KEYFRAME_SHARE);
    if (pruneDue || !model.size && touched || touched > budget || this.sinceKey + touched > budget * 2) {
      const pruned = this.writeKey(active.filter((candidate) => present.has(candidate.id)), signature, index);
      return result("key", added.length, changed.length, removed.length, pruned, started);
    }
    const delta = new DeltaWriter(model);
    for (const id of removed) delta.remove(id);
    for (const candidate of changed) delta.change(candidate, tokensFor(candidate, tokensOf), prints.get(candidate.id)!, keep(candidate));
    for (const candidate of placementOrder(added)) delta.add(candidate, tokensFor(candidate, tokensOf), prints.get(candidate.id)!, keep(candidate));
    delta.finish();
    this.flushTouches(delta);
    delta.run(["m", { signature }]);
    this.appendDelta(delta.ops, touched);
    return result(touched ? "delta" : "none", added.length, changed.length, removed.length, 0, started);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.touches.size) { const delta = new DeltaWriter(this.model); this.flushTouches(delta); this.appendDelta(delta.ops, 0); }
    } finally {
      closeSync(this.fd);
      releaseLock(`${this.path}.lock`);
    }
  }

  private flushTouches(delta: DeltaWriter): void {
    for (const [id, at] of this.touches) if (this.model.nodeOf(id) !== undefined) delta.run(["t", id, at]);
    this.touches.clear();
  }

  private appendDelta(ops: readonly Op[], changed: number): void {
    this.end = appendFrame(this.fd, this.end, FrameKind.Delta, Buffer.from(JSON.stringify({ ops, changed }), "utf8"));
    this.sinceKey += changed;
  }

  private lastSeen(candidate: ContextCandidate): number {
    const n = this.model.nodeOf(candidate.id);
    return Math.max(candidate.createdAt, n === undefined ? 0 : this.model.usedAt(n), this.touches.get(candidate.id) ?? 0);
  }

  private hasExpired(now: number): boolean {
    if (this.days <= 0) return false;
    const seen = (n: number) => Math.max(this.model.createdAt(n), this.model.usedAt(n));
    let latest = 0;
    for (let n = 0; n < this.model.indexSpace; n++) if (this.model.live(n)) latest = Math.max(latest, seen(n));
    const cutoff = Math.min(now, latest) - this.days * DAY_MS;
    for (let n = 0; n < this.model.indexSpace; n++) {
      if (this.model.live(n) && !this.model.kept(n) && seen(n) < cutoff) return true;
    }
    return false;
  }

  private writeKey(active: readonly ContextCandidate[], signature: string, index?: ContextSearchIndex): number {
    const now = this.now();
    const seen = new Map(active.map((candidate) => [candidate.id, this.lastSeen(candidate)]));
    let horizon = this.model.meta.horizon;
    let kept = active;
    if (this.days > 0) {
      const latest = active.reduce((max, candidate) => Math.max(max, seen.get(candidate.id)!), 0);
      const cutoff = Math.min(now, latest) - this.days * DAY_MS;
      const expired = kept.filter((candidate) => !keep(candidate) && seen.get(candidate.id)! < cutoff);
      for (const candidate of expired) horizon = Math.max(horizon, seen.get(candidate.id)!);
      if (expired.length) { const out = new Set(expired); kept = kept.filter((candidate) => !out.has(candidate)); }
    }
    for (let round = 0; ; round++) {
      const search = kept.length === index?.candidates.length ? index : new ContextSearchIndex(kept, index, false);
      const payload = this.encode(search, signature, horizon, now);
      const removable = kept.filter((candidate) => !keep(candidate));
      if (payload.length <= this.maxBytes * SIZE_TARGET || !removable.length || round >= 6) {
        writeFileAtomic(this.path, this.model.meta.createdAt, payload);
        closeSync(this.fd);
        this.fd = openSync(this.path, "r+");
        this.end = fstatSync(this.fd).size;
        this.model = new GraphMemory(new FileSource(this.fd, KEY_OFFSET, this.ramBytes));
        this.model.warm();
        this.sinceKey = 0;
        this.touches.clear();
        return active.length - kept.length;
      }
      const share = Math.min(0.9, 1 - (this.maxBytes * SIZE_TARGET) / payload.length + 0.05);
      const drop = removable.sort((a, b) => seen.get(a.id)! - seen.get(b.id)!).slice(0, Math.max(1, Math.ceil(removable.length * share)));
      for (const candidate of drop) horizon = Math.max(horizon, seen.get(candidate.id)!);
      const out = new Set(drop);
      kept = kept.filter((candidate) => !out.has(candidate));
    }
  }

  private encode(search: ContextSearchIndex, signature: string, horizon: number, now: number): Buffer {
    const clusters = buildClusterIndex(search);
    const nodes: NodeInput[] = [];
    const edges: [string, string, number][] = [];
    const pending: [string, string][] = [];
    const subjects = new Map<string, number>();
    const ids = new Set(search.candidates.map((candidate) => candidate.id));
    for (const [c, cluster] of clusters.clusters.entries()) {
      for (const member of cluster.members) {
        const old = this.model.nodeOf(member.id);
        nodes.push({ candidate: member, tokens: clusters.state.tokensOf.get(member.id) ?? tokensFor(member, new Map()), cluster: c,
          created: member.createdAt, used: Math.max(this.touches.get(member.id) ?? 0, old === undefined ? member.createdAt : this.model.usedAt(old)),
          keep: keep(member), fingerprint: fingerprint(member) });
        for (const neighbor of search.links.explicit?.(member.id) ?? search.links.neighbors(member.id)) if (neighbor.weight >= MENTION_WEIGHT) edges.push([member.id, neighbor.candidate.id, neighbor.weight]);
        for (const target of member.links) if (target !== member.id && !ids.has(target)) pending.push([target, member.id]);
        const subject = member.subject.trim().toLowerCase();
        if (subject.length >= 3 && !subjects.has(subject)) subjects.set(subject, c);
      }
    }
    const metas: ClusterMeta[] = clusters.clusters.map((cluster) => ({ label: cluster.label, terms: cluster.terms, scopes: cluster.scopes, lastAt: cluster.lastAt }));
    return encodeKey({ meta: { signature, horizon, prunedAt: now, createdAt: this.model.meta.createdAt }, nodes, clusters: metas, edges, pending, subjects: [...subjects] });
  }
}

function keep(candidate: ContextCandidate): boolean { return candidate.kind === "decision"; }

function tokensFor(candidate: ContextCandidate, known: ReadonlyMap<string, readonly string[]>): readonly string[] {
  return known.get(candidate.id) ?? tokenize(`${candidate.terms.join(" ")} ${candidate.subject} ${candidate.summary} ${candidate.body}`);
}

function result(frame: SyncResult["frame"], added: number, changed: number, removed: number, pruned: number, started: number): SyncResult {
  return { frame, added, changed, removed, pruned, ms: performance.now() - started };
}


function acquireLock(path: string): boolean {
  try { writeFileSync(path, String(process.pid), { flag: "wx" }); return true; } catch { }
  try {
    const pid = Number(readFileSync(path, "utf8"));
    if (pid && pid !== process.pid && alive(pid)) return false;
    writeFileSync(path, String(process.pid));
    return true;
  } catch { return false; }
}

function releaseLock(path: string): void {
  try { if (Number(readFileSync(path, "utf8")) === process.pid) unlinkSync(path); } catch { }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}
