import { readSync } from "node:fs";
import { Sections } from "./talosmem-format.js";

type Typed = Uint8Array | Uint16Array | Uint32Array | Float64Array;
type Ctor<T extends Typed> = { new (buffer: ArrayBufferLike, offset: number, length: number): T; new (length: number): T; readonly BYTES_PER_ELEMENT: number };

export interface KeySource {
  whole(i: number): Buffer;
  json<T>(i: number): T;
  bytes(i: number, start: number, end: number): Buffer;
  u8(i: number, from: number, to: number): Uint8Array;
  u16(i: number, from: number, to: number): Uint16Array;
  u32(i: number, from: number, to: number): Uint32Array;
  length(i: number): number;
  preload(i: number, start: number, end: number): boolean;
  readonly residentBytes: number;
  readonly cacheBudget: number;
}

export class BufferSource implements KeySource {
  private readonly s: Sections;
  private readonly views = new Map<number, Typed>();
  constructor(private readonly buffer: Buffer, offset: number) { this.s = new Sections(buffer, offset); }
  get residentBytes(): number { return this.buffer.length; }
  get cacheBudget(): number { return Infinity; }
  whole(i: number): Buffer { return this.s.bytes(i); }
  json<T>(i: number): T { return this.s.json<T>(i); }
  length(i: number): number { return this.s.bytes(i).length; }
  bytes(i: number, start: number, end: number): Buffer { return this.s.bytes(i).subarray(start, end); }
  u8(i: number, from: number, to: number): Uint8Array { return this.view(i, () => this.s.u8(i)).subarray(from, to); }
  u16(i: number, from: number, to: number): Uint16Array { return this.view(i, () => this.s.u16(i)).subarray(from, to); }
  u32(i: number, from: number, to: number): Uint32Array { return this.view(i, () => this.s.u32(i)).subarray(from, to); }
  preload(): boolean { return true; }

  private view<T extends Typed>(i: number, make: () => T): T {
    let view = this.views.get(i) as T | undefined;
    if (!view) { view = make(); this.views.set(i, view); }
    return view;
  }
}

export function typedOf<T extends Typed>(raw: Buffer, C: Ctor<T>): T {
  const width = C.BYTES_PER_ELEMENT, count = Math.floor(raw.length / width);
  if (raw.byteOffset % width === 0) return new C(raw.buffer, raw.byteOffset, count);
  const copy = new C(count);
  new Uint8Array(copy.buffer).set(raw.subarray(0, count * width));
  return copy;
}

const PAGE = 65_536;
const MIN_CACHE = 4 * PAGE;
const PAGES_PER_SECTION = 2 ** 20;

export class FileSource implements KeySource {
  private readonly starts: number[] = [];
  private readonly lengths: number[] = [];
  private readonly pages = new Map<number, Buffer>();
  private cached = 0;
  private wholeBytes = 0;

  constructor(private readonly fd: number, offset: number, private readonly budget: number) {
    const head = Buffer.alloc(8);
    readFully(fd, head, offset);
    const count = head.readUInt32LE(0);
    let at = offset + 8;
    for (let i = 0; i < count; i++) {
      readFully(fd, head, at);
      const length = head.readUInt32LE(0);
      this.starts.push(at + 8);
      this.lengths.push(length);
      at += 8 + length;
      at += (8 - ((at - offset) % 8)) % 8;
    }
  }

  get residentBytes(): number { return this.wholeBytes + this.cached; }
  get cacheBudget(): number { return Math.max(MIN_CACHE, this.budget - this.wholeBytes); }
  length(i: number): number { return this.lengths[i] ?? 0; }

  whole(i: number): Buffer {
    const out = Buffer.allocUnsafeSlow(this.lengths[i]!);
    readFully(this.fd, out, this.starts[i]!);
    this.wholeBytes += out.length;
    return out;
  }

  json<T>(i: number): T {
    const out = Buffer.allocUnsafeSlow(this.lengths[i]!);
    readFully(this.fd, out, this.starts[i]!);
    this.wholeBytes += out.length;
    return JSON.parse(out.toString("utf8")) as T;
  }

  bytes(i: number, start: number, end: number): Buffer {
    if (end <= start) return Buffer.alloc(0);
    const first = Math.floor(start / PAGE), last = Math.floor((end - 1) / PAGE);
    if (first === last) return this.page(i, first).subarray(start - first * PAGE, end - first * PAGE);
    const out = Buffer.allocUnsafeSlow(end - start);
    for (let p = first; p <= last; p++) {
      const page = this.page(i, p);
      const from = Math.max(start, p * PAGE) - p * PAGE, to = Math.min(end, (p + 1) * PAGE) - p * PAGE;
      page.copy(out, p * PAGE + from - start, from, to);
    }
    return out;
  }

  u8(i: number, from: number, to: number): Uint8Array { return this.typed(i, from, to, Uint8Array); }
  u16(i: number, from: number, to: number): Uint16Array { return this.typed(i, from, to, Uint16Array); }
  u32(i: number, from: number, to: number): Uint32Array { return this.typed(i, from, to, Uint32Array); }

  preload(i: number, start: number, end: number): boolean {
    for (let p = Math.floor(start / PAGE); p * PAGE < end; p++) {
      if (this.cached + PAGE > this.cacheBudget && !this.pages.has(i * PAGES_PER_SECTION + p)) return false;
      this.page(i, p);
    }
    return true;
  }

  private typed<T extends Typed>(i: number, from: number, to: number, C: Ctor<T>): T {
    const width = C.BYTES_PER_ELEMENT;
    const raw = this.bytes(i, from * width, to * width);
    if (raw.byteOffset % width === 0) return new C(raw.buffer, raw.byteOffset, to - from);
    const copy = new C(to - from);
    new Uint8Array(copy.buffer).set(raw);
    return copy;
  }

  private page(i: number, p: number): Buffer {
    const key = i * PAGES_PER_SECTION + p;
    const hit = this.pages.get(key);
    if (hit) { this.pages.delete(key); this.pages.set(key, hit); return hit; }
    const size = Math.min(PAGE, this.lengths[i]! - p * PAGE);
    const page = Buffer.allocUnsafeSlow(size);
    readFully(this.fd, page, this.starts[i]! + p * PAGE);
    this.pages.set(key, page);
    this.cached += size;
    for (const [old, buffer] of this.pages) {
      if (this.cached <= this.cacheBudget || old === key) break;
      this.pages.delete(old);
      this.cached -= buffer.length;
    }
    return page;
  }
}

function readFully(fd: number, into: Buffer, position: number): void {
  let done = 0;
  while (done < into.length) {
    const n = readSync(fd, into, done, into.length - done, position + done);
    if (n <= 0) throw new Error("talosmem: file troncato");
    done += n;
  }
}
