import { closeSync, fstatSync, fsyncSync, openSync, readFileSync, readSync, renameSync, writeSync } from "node:fs";
import zlib from "node:zlib";

export const FORMAT_VERSION = 1;
export const HEADER_BYTES = 32;
export const FRAME_HEADER_BYTES = 16;
const MAGIC = Buffer.from("TALOSMEM", "latin1");
const FRAME_TAG = 0x4d415246;

export const FrameKind = { Key: 1, Delta: 2 } as const;
export type FrameKind = (typeof FrameKind)[keyof typeof FrameKind];

export interface Frame {
  readonly kind: FrameKind;
  readonly offset: number;
  readonly length: number;
}

export interface FileFrames {
  readonly buffer: Buffer;
  readonly frames: readonly Frame[];
  readonly validBytes: number;
}


const nativeCrc = (zlib as { crc32?: (data: Uint8Array, value?: number) => number }).crc32;
let table: Uint32Array | undefined;

export function crc32(data: Uint8Array, previous = 0): number {
  if (nativeCrc) return nativeCrc(data, previous) >>> 0;
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = (previous ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}


export function fileHeader(createdAt: number): Buffer {
  const out = Buffer.alloc(HEADER_BYTES);
  MAGIC.copy(out, 0);
  out.writeUInt16LE(FORMAT_VERSION, 8);
  out.writeDoubleLE(createdAt, 16);
  return out;
}

export function frameBytes(kind: FrameKind, payload: Uint8Array): Buffer {
  const head = Buffer.alloc(FRAME_HEADER_BYTES);
  head.writeUInt32LE(FRAME_TAG, 0);
  head.writeUInt8(kind, 4);
  head.writeUInt32LE(payload.length, 8);
  head.writeUInt32LE(crc32(payload), 12);
  return Buffer.concat([head, payload]);
}

export function readFrames(path: string): FileFrames | undefined {
  const buffer = readFileSync(path);
  if (buffer.length < HEADER_BYTES || !buffer.subarray(0, 8).equals(MAGIC) || buffer.readUInt16LE(8) !== FORMAT_VERSION) return undefined;
  const frames: Frame[] = [];
  let at = HEADER_BYTES;
  while (at + FRAME_HEADER_BYTES <= buffer.length) {
    if (buffer.readUInt32LE(at) !== FRAME_TAG) break;
    const kind = buffer.readUInt8(at + 4) as FrameKind;
    const length = buffer.readUInt32LE(at + 8);
    const offset = at + FRAME_HEADER_BYTES;
    if (offset + length > buffer.length || crc32(buffer.subarray(offset, offset + length)) !== buffer.readUInt32LE(at + 12)) break;
    frames.push({ kind, offset, length });
    at = offset + length;
  }
  return { buffer, frames, validBytes: at };
}

export interface ScannedFrames {
  readonly key?: Frame;
  readonly deltas: readonly Buffer[];
  readonly validBytes: number;
  readonly fileBytes: number;
}

const CHUNK = 1_048_576;

export function scanFrames(fd: number): ScannedFrames | undefined {
  const size = fstatSync(fd).size;
  const head = Buffer.alloc(Math.max(HEADER_BYTES, FRAME_HEADER_BYTES));
  if (size < HEADER_BYTES || readSync(fd, head, 0, HEADER_BYTES, 0) < HEADER_BYTES) return undefined;
  if (!head.subarray(0, 8).equals(MAGIC) || head.readUInt16LE(8) !== FORMAT_VERSION) return undefined;
  let key: Frame | undefined;
  const deltas: Buffer[] = [];
  const chunk = Buffer.allocUnsafe(CHUNK);
  let at = HEADER_BYTES;
  while (at + FRAME_HEADER_BYTES <= size) {
    if (readSync(fd, head, 0, FRAME_HEADER_BYTES, at) < FRAME_HEADER_BYTES || head.readUInt32LE(0) !== FRAME_TAG) break;
    const kind = head.readUInt8(4) as FrameKind;
    const length = head.readUInt32LE(8);
    const expected = head.readUInt32LE(12);
    const offset = at + FRAME_HEADER_BYTES;
    if (offset + length > size) break;
    if (kind === FrameKind.Key && !key) {
      let crc = 0;
      for (let done = 0; done < length;) {
        const n = readSync(fd, chunk, 0, Math.min(CHUNK, length - done), offset + done);
        if (n <= 0) break;
        crc = crc32(chunk.subarray(0, n), crc);
        done += n;
      }
      if (crc !== expected) break;
      key = { kind, offset, length };
    } else {
      const data = Buffer.allocUnsafe(length);
      if (readSync(fd, data, 0, length, offset) < length || crc32(data) !== expected) break;
      if (kind === FrameKind.Delta) deltas.push(data);
    }
    at = offset + length;
  }
  return { ...(key ? { key } : {}), deltas, validBytes: at, fileBytes: size };
}

export function writeFrameAt(fd: number, position: number, kind: FrameKind, payload: Uint8Array): number {
  const bytes = frameBytes(kind, payload);
  let written = 0;
  while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written, position + written);
  fsyncSync(fd);
  return position + bytes.length;
}

export function writeFileAtomic(path: string, createdAt: number, keyPayload: Uint8Array): void {
  const temp = `${path}.tmp-${process.pid}`;
  const fd = openSync(temp, "w");
  try {
    const bytes = Buffer.concat([fileHeader(createdAt), frameBytes(FrameKind.Key, keyPayload)]);
    let written = 0;
    while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written, written);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
}


type Typed = Uint8Array | Uint16Array | Uint32Array | Float64Array;

export function encodeSections(sections: readonly (Typed | string)[]): Buffer {
  const parts: Buffer[] = [];
  const count = Buffer.alloc(8);
  count.writeUInt32LE(sections.length, 0);
  parts.push(count);
  let size = 8;
  for (const section of sections) {
    const data = typeof section === "string" ? Buffer.from(section, "utf8") : Buffer.from(section.buffer, section.byteOffset, section.byteLength);
    const head = Buffer.alloc(8);
    head.writeUInt32LE(data.length, 0);
    parts.push(head, data);
    size += 8 + data.length;
    const pad = (8 - (size % 8)) % 8;
    if (pad) { parts.push(Buffer.alloc(pad)); size += pad; }
  }
  return Buffer.concat(parts, size);
}

export class Sections {
  private readonly starts: number[] = [];
  private readonly lengths: number[] = [];

  constructor(private readonly buffer: Buffer, offset: number) {
    const count = buffer.readUInt32LE(offset);
    let at = offset + 8;
    for (let i = 0; i < count; i++) {
      const length = buffer.readUInt32LE(at);
      this.starts.push(at + 8);
      this.lengths.push(length);
      at += 8 + length;
      at += (8 - ((at - offset) % 8)) % 8;
    }
  }

  text(i: number): string { return this.bytes(i).toString("utf8"); }
  json<T>(i: number): T { return JSON.parse(this.text(i)) as T; }
  bytes(i: number): Buffer { return this.buffer.subarray(this.starts[i]!, this.starts[i]! + this.lengths[i]!); }
  u8(i: number): Uint8Array { return this.typed(i, Uint8Array, 1); }
  u16(i: number): Uint16Array { return this.typed(i, Uint16Array, 2); }
  u32(i: number): Uint32Array { return this.typed(i, Uint32Array, 4); }
  f64(i: number): Float64Array { return this.typed(i, Float64Array, 8); }

  private typed<T extends Typed>(i: number, Ctor: { new (buffer: ArrayBufferLike, offset: number, length: number): T; new (length: number): T }, width: number): T {
    const start = this.buffer.byteOffset + this.starts[i]!;
    const count = Math.floor(this.lengths[i]! / width);
    if (start % width === 0) return new Ctor(this.buffer.buffer, start, count);
    const copy = new Ctor(count);
    new Uint8Array(copy.buffer).set(this.buffer.subarray(this.starts[i]!, this.starts[i]! + count * width));
    return copy;
  }
}
