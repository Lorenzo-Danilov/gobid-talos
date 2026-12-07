import { closeSync, mkdtempSync, openSync, readSync, rmdirSync, unlinkSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { ScrollbackLine } from "./native-scrollback.js";

export class ScrollbackArchive implements Iterable<ScrollbackLine> {
  private rows: ScrollbackLine[] = [];
  private chars = 0;
  private directory?: string;
  private fd?: number;
  private bytes = 0;

  constructor(private readonly maxChars = 1_000_000) {}
  get retainedChars(): number { return this.chars; }

  push(line: ScrollbackLine): void {
    if (this.rows.length >= 5000 || this.chars + line.text.length > this.maxChars) this.spill();
    if (line.text.length > this.maxChars) this.write(line);
    else { this.rows.push(line); this.chars += line.text.length; }
  }

  private write(line: ScrollbackLine): void {
    if (this.fd === undefined) {
      this.directory = mkdtempSync(join(tmpdir(), "talos-scrollback-"));
      this.fd = openSync(join(this.directory, "rows.jsonl"), "w+", 0o600);
    }
    const data = Buffer.from(JSON.stringify(line) + "\n");
    let offset = 0;
    while (offset < data.length) {
      const written = writeSync(this.fd, data, offset, data.length - offset, this.bytes);
      if (!written) throw new Error("Unable to write terminal scrollback");
      offset += written;
      this.bytes += written;
    }
  }

  private spill(): void {
    for (const row of this.rows) this.write(row);
    this.rows = [];
    this.chars = 0;
  }

  *[Symbol.iterator](): Iterator<ScrollbackLine> {
    if (this.fd !== undefined) {
      const buffer = Buffer.allocUnsafe(64 * 1024);
      const decoder = new StringDecoder("utf8");
      let position = 0;
      let pending = "";
      while (position < this.bytes) {
        const size = readSync(this.fd, buffer, 0, Math.min(buffer.length, this.bytes - position), position);
        if (!size) throw new Error("Unable to read terminal scrollback");
        position += size;
        pending += decoder.write(buffer.subarray(0, size));
        let start = 0;
        let end: number;
        while ((end = pending.indexOf("\n", start)) >= 0) {
          yield JSON.parse(pending.slice(start, end)) as ScrollbackLine;
          start = end + 1;
        }
        pending = pending.slice(start);
      }
    }
    yield* this.rows;
  }

  clear(): void {
    this.rows = [];
    this.chars = 0;
    this.bytes = 0;
    if (this.fd !== undefined) { closeSync(this.fd); this.fd = undefined; }
    if (this.directory) {
      const directory = this.directory;
      this.directory = undefined;
      try { unlinkSync(join(directory, "rows.jsonl")); rmdirSync(directory); }
      catch { }
    }
  }
}
