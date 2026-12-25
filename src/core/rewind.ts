import { unmarkPasted } from "./pasted-text.js";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { mutateConfigObject, readConfigObject } from "./config-storage.js";

interface FileSnapshot { path: string; snapshot: string | null; before: string | null; after?: string | null; mode: number }
export interface RewindCheckpoint { id: string; at: number; prompt: string; head: string | null; endHead?: string | null; files: Record<string, FileSnapshot> }
const bufferHash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const MAX_CHECKPOINTS = 100;
const checkpointsOf = (data: Record<string, unknown>): RewindCheckpoint[] => Array.isArray(data["checkpoints"]) ? data["checkpoints"] as RewindCheckpoint[] : [];
const snapshotsOf = (items: readonly RewindCheckpoint[]) => items.flatMap(item => Object.values(item.files).flatMap(file => file.snapshot ? [file.snapshot] : []));


export interface RewindReference { readonly cwd: string; readonly sessionDir: string; readonly sessionId: string; readonly checkpointId: string; readonly roots: readonly string[] }
export class RewindStore {
  private readonly directory: string;
  private readonly manifest: string;
  private current?: string;
  constructor(private readonly cwd: string, private readonly sessionDir: string, private readonly sessionId: string, private readonly roots: readonly string[] = []) {
    if (!/^[\w.-]+$/.test(sessionId)) throw new Error("Sessione rewind non valida");
    this.directory = join(sessionDir, ".rewind", sessionId); this.manifest = join(this.directory, "index.json");
  }
  list(): readonly RewindCheckpoint[] { return checkpointsOf(readConfigObject(this.manifest)); }
  begin(head: string | null, prompt: string): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const item: RewindCheckpoint = { id: randomUUID(), at: Date.now(), prompt: unmarkPasted(prompt).slice(0, 400), head, files: {} };
    let kept: RewindCheckpoint[] = [], dropped = false, fresh = false;
    mutateConfigObject(this.manifest, data => {
      const all = [...checkpointsOf(data), item]; kept = all.slice(-MAX_CHECKPOINTS);
      dropped = all.length > kept.length && snapshotsOf(all.slice(0, all.length - kept.length)).length > 0;
      fresh = data["checkpoints"] === undefined;
      return { ...data, checkpoints: kept };
    }, () => { if (dropped || fresh) this.sweep(kept); });
    this.current = item.id;
  }
  private sweep(kept: readonly RewindCheckpoint[]): void {
    const retained = new Set(snapshotsOf(kept));
    for (const file of readdirSync(this.directory)) if (/^[\w-]+\.bin$/.test(file) && !retained.has(file)) try { unlinkSync(join(this.directory, file)); } catch { }
  }
  reference(): RewindReference { if (!this.current) throw new Error("Checkpoint non avviato"); return { cwd: this.cwd, sessionDir: this.sessionDir, sessionId: this.sessionId, checkpointId: this.current, roots: this.roots }; }
  withRoots(roots: readonly string[]): RewindStore { return RewindStore.attach({ ...this.reference(), roots }); }
  static attach(reference: RewindReference): RewindStore {
    if (!/^[\w-]{1,100}$/.test(reference.checkpointId)) throw new Error("Riferimento rewind non valido");
    const store = new RewindStore(reference.cwd, reference.sessionDir, reference.sessionId, reference.roots); store.current = reference.checkpointId; return store;
  }
  finish(endHead: string | null): void {
    if (!this.current) return;
    mutateConfigObject(this.manifest, data => {
      const items = checkpointsOf(data), item = items.find(entry => entry.id === this.current);
      if (!item || item.endHead === endHead) return undefined;
      return { ...data, checkpoints: items.map(entry => entry === item ? { ...entry, endHead } : entry) };
    });
  }
  includes(input: string): boolean { try { this.path(input); return true; } catch { return false; } }
  private path(input: string): string {
    const target = resolve(this.cwd, input); let parent = dirname(target);
    while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
    const actual = existsSync(target) ? realpathSync(target) : resolve(realpathSync(parent), relative(parent, target));
    if (![this.cwd, ...this.roots].filter(existsSync).some(root => { const rel = relative(realpathSync(root), actual); return rel === "" || rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel); })) throw new Error("Rewind: file fuori dalle radici autorizzate");
    if (target.startsWith(this.directory + sep) || existsSync(target) && lstatSync(target).isSymbolicLink()) throw new Error("Rewind: destinazione non supportata");
    return actual;
  }
  before(input: string): void {
    if (!this.current) return;
    const path = this.path(input), key = bufferHash(Buffer.from(path)), current = this.current;
    mutateConfigObject(this.manifest, manifest => {
      const items = checkpointsOf(manifest), checkpoint = items.find(item => item.id === current);
      if (!checkpoint || checkpoint.files[key]) return undefined;
      const stat = existsSync(path) ? lstatSync(path) : null;
      if (stat && (!stat.isFile() || stat.size > 32 * 1024 * 1024)) throw new Error("Rewind: file non regolare o superiore a 32 MiB");
      const data = stat ? readFileSync(path) : null, snapshot = data ? `${current}-${key}.bin` : null;
      if (snapshot) writeFileSync(join(this.directory, snapshot), data!, { mode: 0o600 });
      const entry: FileSnapshot = { path, snapshot, before: data ? bufferHash(data) : null, mode: stat ? stat.mode & 0o777 : 0o644 };
      return { ...manifest, checkpoints: items.map(item => item === checkpoint ? { ...item, files: { ...item.files, [key]: entry } } : item) };
    });
  }
  after(input: string): void {
    if (!this.current) return;
    const path = this.path(input), key = bufferHash(Buffer.from(path)), current = this.current;
    mutateConfigObject(this.manifest, data => {
      const items = checkpointsOf(data), checkpoint = items.find(item => item.id === current), file = checkpoint?.files[key];
      if (!checkpoint || !file) return undefined;
      const after = existsSync(path) ? bufferHash(readFileSync(path)) : null;
      if (file.after === after) return undefined;
      return { ...data, checkpoints: items.map(item => item === checkpoint ? { ...item, files: { ...item.files, [key]: { ...file, after } } } : item) };
    });
  }
  plan(id: string): readonly { file: FileSnapshot; expected: string | null }[] {
    const items = this.list(), index = items.findIndex(item => item.id === id);
    if (index < 0) throw new Error("Checkpoint rewind non trovato");
    const plan = new Map<string, { file: FileSnapshot; expected: string | null }>();
    for (const item of items.slice(index)) for (const [key, file] of Object.entries(item.files)) {
      this.path(file.path); const entry = plan.get(key);
      plan.set(key, { file: entry?.file ?? file, expected: file.after === undefined ? file.before : file.after });
    }
    return [...plan.values()];
  }
  restore(id: string): void {
    const plan = this.plan(id), rollback = new Map<string, { data: Buffer | null; mode: number }>();
    for (const { file, expected } of plan) {
      const path = this.path(file.path), current = existsSync(path) ? readFileSync(path) : null;
      if ((current ? bufferHash(current) : null) !== expected) throw new Error(`File modificato fuori dal checkpoint: ${relative(this.cwd, path)}. Nessun file ripristinato.`);
      if (file.snapshot && (!/^[\w.-]+$/.test(file.snapshot) || bufferHash(readFileSync(join(this.directory, file.snapshot))) !== file.before)) throw new Error("Snapshot rewind non valido");
      rollback.set(path, { data: current, mode: existsSync(path) ? lstatSync(path).mode & 0o777 : file.mode });
    }
    const replace = (path: string, data: Buffer | null, mode: number) => {
      if (data === null) { if (existsSync(path)) unlinkSync(path); return; }
      mkdirSync(dirname(path), { recursive: true }); const temporary = path + ".talos-rewind-" + randomUUID();
      try { writeFileSync(temporary, data, { mode }); renameSync(temporary, path); }
      finally { if (existsSync(temporary)) unlinkSync(temporary); }
    };
    try {
      for (const { file } of plan) replace(file.path, file.snapshot ? readFileSync(join(this.directory, file.snapshot)) : null, file.mode);
    } catch (error) {
      for (const { file } of plan) { try { replace(file.path, rollback.get(file.path)?.data ?? null, rollback.get(file.path)?.mode ?? file.mode); } catch {} }
      throw error;
    }
    let kept: RewindCheckpoint[] = [];
    mutateConfigObject(this.manifest, data => {
      const items = checkpointsOf(data), index = items.findIndex(item => item.id === id);
      kept = index < 0 ? items : items.slice(0, index);
      return { ...data, checkpoints: kept };
    }, () => this.sweep(kept));
  }
}
