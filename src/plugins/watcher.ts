import { sha256Hex } from "../core/sha256.js";
import {createHash} from "node:crypto";
import {lstat, readdir, readFile} from "node:fs/promises";
import {join} from "node:path";

interface WatchOptions {
  paths(): {roots: readonly string[]; files: readonly string[]};
  schedule(work: (signal: AbortSignal) => Promise<void>, signal: AbortSignal): Promise<unknown>;
  refresh(signal: AbortSignal): Promise<void>;
  onError(error: unknown): void;
}
export class PluginChangeWatcher {
  private readonly lifetime = new AbortController();
  private readonly cache = new Map<string, {stamp: string; digest: string}>();
  private baseline: string | undefined;
  private checking = false;
  private pending = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(private readonly options: WatchOptions) {}
  async start(interval = 1000): Promise<void> {
    await this.check();
    if (!this.lifetime.signal.aborted && !this.timer) {
      this.timer = setInterval(() => {void this.check();}, interval);
      this.timer.unref();
    }
  }
  close(): void {this.lifetime.abort(); if (this.timer) clearInterval(this.timer); this.cache.clear();}
  async check(): Promise<void> {
    if (this.checking || this.pending || this.lifetime.signal.aborted) return;
    this.checking = true;
    try {
      const fingerprint = await this.snapshot();
      if (this.lifetime.signal.aborted) return;
      if (this.baseline === undefined) {this.baseline = fingerprint; return;}
      if (fingerprint === this.baseline) return;
      this.pending = true;
      void this.options.schedule(async signal => {
        signal.throwIfAborted();
        const before = await this.snapshot();
        signal.throwIfAborted();
        if (before === this.baseline) return;
        await this.options.refresh(signal);
        this.baseline = before;
      }, this.lifetime.signal).catch(error => {
        if (!this.lifetime.signal.aborted) this.options.onError(error);
      }).finally(() => {this.pending = false;});
    } catch (error) {this.pending = false; if (!this.lifetime.signal.aborted) this.options.onError(error);}
    finally {this.checking = false;}
  }
  private async snapshot(): Promise<string> {
    const hash = createHash("sha256"), seen = new Set<string>();
    let count = 0, bytes = 0;
    const visit = async (path: string, depth: number, directory: boolean): Promise<void> => {
      this.lifetime.signal.throwIfAborted();
      if (seen.has(path)) return;
      seen.add(path);
      if (++count > 10000 || depth > 16) throw new Error("Limite watcher plugin superato");
      let stat;
      try {stat = await lstat(path);} catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        hash.update(JSON.stringify([path, "missing"])); return;
      }
      if (stat.isSymbolicLink()) {hash.update(JSON.stringify([path, "symlink"])); return;}
      if (stat.isDirectory() && directory) {
        hash.update(JSON.stringify([path, "directory"]));
        for (const name of (await readdir(path)).sort()) {
          if ([".git", "node_modules", ".data"].includes(name)) continue;
          await visit(join(path, name), depth + 1, true);
        }
      } else if (stat.isFile()) {
        bytes += stat.size;
        if (bytes > 100 * 1024 * 1024) throw new Error("Limite dimensione watcher plugin superato");
        const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs, stat.mode].join(":");
        let cached = this.cache.get(path);
        if (cached?.stamp !== stamp) {
          cached = {stamp, digest: sha256Hex(await readFile(path))};
          this.cache.set(path, cached);
        }
        hash.update(JSON.stringify([path, stat.mode, cached!.digest]));
      } else hash.update(JSON.stringify([path, "other"]));
    };
    const paths = this.options.paths();
    for (const path of [...new Set(paths.files)].sort()) await visit(path, 0, false);
    for (const path of [...new Set(paths.roots)].sort()) await visit(path, 0, true);
    for (const path of this.cache.keys()) if (!seen.has(path)) this.cache.delete(path);
    return hash.digest("hex");
  }
}
