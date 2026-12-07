import { openSync, readSync, closeSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

export function* conversationJsonLines(path: string, maxBytes: number): Generator<unknown> {
  const descriptor = openSync(path, "r");
  const buffer = Buffer.allocUnsafe(64 * 1024);
  const decoder = new StringDecoder("utf8");
  let pending = "";
  let remaining = maxBytes;
  let line = 0;
  const parse = (record: string): unknown => {
    line++;
    if (Buffer.byteLength(record) > 32 * 1024 * 1024)
      throw new Error(`Conversation record at line ${line} exceeds 32 MiB.`);
    if (!record.trim()) return undefined;
    try { return JSON.parse(record) as unknown; }
    catch { throw new Error(`Invalid JSON at line ${line}`); }
  };
  try {
    for (;;) {
      const size = remaining > 0 ? readSync(descriptor, buffer, 0, Math.min(buffer.length, remaining), null) : 0;
      remaining -= size;
      pending += size ? decoder.write(buffer.subarray(0, size)) : decoder.end();
      let start = 0;
      let end: number;
      while ((end = pending.indexOf("\n", start)) !== -1) {
        const value = parse(pending.slice(start, end));
        if (value !== undefined) yield value;
        start = end + 1;
      }
      pending = pending.slice(start);
      if (Buffer.byteLength(pending) > 32 * 1024 * 1024)
        throw new Error(`Conversation record at line ${line + 1} exceeds 32 MiB.`);
      if (!size) break;
    }
    if (pending) {
      const value = parse(pending);
      if (value !== undefined) yield value;
    }
  } finally { closeSync(descriptor); }
}
