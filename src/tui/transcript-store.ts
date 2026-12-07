import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Chunk { readonly start: number; readonly count: number; readonly offset: number; readonly bytes: number }

export class TranscriptStore<T> {
  private tail: T[] = [];
  private tailChars = 0;
  private stored = 0;
  private chunks: Chunk[] = [];
  private cache = new Map<number, readonly T[]>();
  private directory?: string;
  private fd?: number;
  private bytes = 0;
  constructor(private readonly maxChars = 256_000, private readonly maxItems = 512) {}
  get length(): number { return this.stored + this.tail.length; }
  get retainedChars(): number { return this.tailChars; }

  push(value: T): void {
    const size = JSON.stringify(value).length;
    if (this.tail.length && (this.tail.length >= this.maxItems || this.tailChars + size > this.maxChars)) this.spill();
    this.tail.push(value); this.tailChars += size;
    if (this.tailChars >= this.maxChars) this.spill();
  }
  get(index: number): T | undefined {
    if (index < 0 || index >= this.length) return undefined;
    if (index >= this.stored) return this.tail[index - this.stored];
    const chunk = this.chunkAt(index);
    return this.load(chunk)[index - this.chunks[chunk]!.start];
  }
  set(index: number, value: T): void {
    if (index < 0 || index >= this.length) return;
    if (index >= this.stored) {
      const at = index - this.stored;
      this.tailChars += JSON.stringify(value).length - JSON.stringify(this.tail[at]).length;
      this.tail[at] = value;
      if (this.tailChars >= this.maxChars) this.spill();
      return;
    }
    const chunk = this.chunkAt(index), previous = this.chunks[chunk]!;
    const values = [...this.load(chunk)]; values[index - previous.start] = value;
    this.chunks[chunk] = this.write(values, previous.start);
    this.cache.delete(chunk);
  }
  slice(start = 0, end = this.length): T[] {
    const rows: T[] = [];
    for (const value of this.from(start, end)) rows.push(value);
    return rows;
  }
  *from(start = 0, end = this.length): IterableIterator<T> {
    let index = Math.max(0, start);
    const limit = Math.min(end, this.length);
    while (index < Math.min(limit, this.stored)) {
      const chunk = this.chunkAt(index), info = this.chunks[chunk]!;
      const values = this.load(chunk), stop = Math.min(limit, info.start + info.count);
      while (index < stop) yield values[index++ - info.start]!;
    }
    while (index < limit) yield this.tail[index++ - this.stored]!;
  }
  clear(): void {
    this.tail = []; this.tailChars = 0; this.stored = 0; this.chunks = []; this.cache.clear(); this.bytes = 0;
    if (this.fd !== undefined) { closeSync(this.fd); this.fd = undefined; }
    if (this.directory) {
      const directory = this.directory; this.directory = undefined;
      try { rmSync(directory, { recursive: true, force: true }); } catch { }
    }
  }
  private chunkAt(index: number): number {
    let low = 0, high = this.chunks.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (this.chunks[mid]!.start <= index) low = mid; else high = mid - 1;
    }
    return low;
  }
  private spill(): void {
    this.chunks.push(this.write(this.tail, this.stored));
    this.stored += this.tail.length; this.tail = []; this.tailChars = 0;
  }
  private write(values: readonly T[], start: number): Chunk {
    if (this.fd === undefined) {
      this.directory = mkdtempSync(join(tmpdir(), "talos-transcript-"));
      this.fd = openSync(join(this.directory, "chunks.json"), "w+", 0o600);
    }
    const buffer = Buffer.from(JSON.stringify(values));
    const offset = this.bytes;
    let written = 0;
    while (written < buffer.length) {
      const size = writeSync(this.fd, buffer, written, buffer.length - written, offset + written);
      if (!size) throw new Error("Unable to write transcript cache");
      written += size;
    }
    this.bytes += written;
    return { start, count: values.length, offset, bytes: written };
  }
  private load(index: number): readonly T[] {
    const cached = this.cache.get(index);
    if (cached) return cached;
    const chunk = this.chunks[index]!, buffer = Buffer.allocUnsafe(chunk.bytes);
    let read = 0;
    while (read < buffer.length) {
      const size = readSync(this.fd!, buffer, read, buffer.length - read, chunk.offset + read);
      if (!size) throw new Error("Unable to read transcript cache");
      read += size;
    }
    const values = JSON.parse(buffer.toString("utf8")) as T[];
    if (chunk.bytes <= this.maxChars * 2) {
      this.cache.set(index, values);
      if (this.cache.size > 2) this.cache.delete(this.cache.keys().next().value!);
    }
    return values;
  }
}
