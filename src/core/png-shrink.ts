import { Readable } from "node:stream";
import { promisify } from "node:util";
import { createInflate, deflate } from "node:zlib";

const SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const MAX_PIXELS = 100_000_000;
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function pngCrc(data: Buffer): number {
  let value = 0xffffffff;
  for (const byte of data) value = crcTable[(value ^ byte) & 255]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

export function paeth(a: number, b: number, c: number): number {
  const p = a + b - c, aa = Math.abs(p - a), bb = Math.abs(p - b), cc = Math.abs(p - c);
  return aa <= bb && aa <= cc ? a : bb <= cc ? b : c;
}

interface PngLayout { readonly width: number; readonly height: number; readonly kind: number; readonly data: readonly Buffer[]; readonly palette?: Buffer; readonly alpha?: Buffer }

function readLayout(png: Buffer): PngLayout | undefined {
  if (!png.subarray(0, 8).equals(SIGNATURE) || png.length < 45) return undefined;
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), kind = png[25]!, data: Buffer[] = [];
  let palette: Buffer | undefined, alpha: Buffer | undefined;
  if (png[24] !== 8 || png[28] !== 0 || !CHANNELS[kind] || !width || !height || width * height > MAX_PIXELS) return undefined;
  for (let at = 8; at + 12 <= png.length;) {
    const size = png.readUInt32BE(at), name = png.toString("latin1", at + 4, at + 8), end = at + 12 + size;
    if (end > png.length || name === "acTL") return undefined;
    const body = png.subarray(at + 8, end - 4);
    if (name === "IDAT") data.push(body);
    if (name === "PLTE") palette = body;
    if (name === "tRNS") alpha = body;
    at = end;
  }
  if (!data.length || kind === 3 && !palette || kind !== 3 && alpha) return undefined;
  return { width, height, kind, data, ...(palette ? { palette } : {}), ...(alpha ? { alpha } : {}) };
}

function unfilter(row: Buffer, previous: Buffer, filter: number, bpp: number): void {
  for (let at = 0; at < row.length; at++) {
    const a = at >= bpp ? row[at - bpp]! : 0, b = previous[at]!, c = at >= bpp ? previous[at - bpp]! : 0;
    row[at] = row[at]! + (filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth(a, b, c) : 0);
  }
}

const packed = promisify(deflate) as (data: Buffer) => Promise<Buffer>;

function chunk(name: string, body: Buffer): Buffer {
  const out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length, 0); out.write(name, 4, "latin1"); body.copy(out, 8);
  out.writeUInt32BE(pngCrc(out.subarray(4, body.length + 8)), body.length + 8);
  return out;
}

export async function encodePng(width: number, height: number, pixels: Buffer, channels: 3 | 4): Promise<Buffer> {
  const stride = width * channels, raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const from = y * stride, to = y * (stride + 1) + 1;
    raw[to - 1] = 4;
    for (let at = 0; at < stride; at++) {
      const a = at >= channels ? pixels[from + at - channels]! : 0, b = y ? pixels[from + at - stride]! : 0, c = y && at >= channels ? pixels[from + at - stride - channels]! : 0;
      raw[to + at] = pixels[from + at]! - paeth(a, b, c);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = channels === 4 ? 6 : 2;
  return Buffer.concat([SIGNATURE, chunk("IHDR", head), chunk("IDAT", await packed(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export async function shrinkPng(png: Buffer, target: { readonly width: number; readonly height: number }, signal: AbortSignal): Promise<Buffer | undefined> {
  const layout = readLayout(png);
  if (!layout || target.width > layout.width || target.height > layout.height) return undefined;
  const { width, height, kind, palette, alpha } = layout, bpp = CHANNELS[kind]!, stride = width * bpp;
  const sums = new Float64Array(target.width * 4), pixels = Buffer.alloc(target.width * target.height * 4), counts = new Float64Array(target.width);
  const columns = Uint32Array.from({ length: width }, (_, x) => Math.floor(x * target.width / width));
  let row = Buffer.alloc(stride + 1), older = Buffer.alloc(stride + 1), previous = Buffer.alloc(stride), filled = 0, y = 0, transparent = false;
  const flush = (line: number): void => {
    for (let x = 0; x < target.width; x++) {
      const at = x * 4, a = sums[at + 3]!, to = (line * target.width + x) * 4;
      for (let channel = 0; channel < 3; channel++) pixels[to + channel] = a ? Math.round(sums[at + channel]! / a) : 0;
      pixels[to + 3] = Math.round(a / Math.max(1, counts[x]!));
      if (pixels[to + 3] !== 255) transparent = true;
    }
    sums.fill(0); counts.fill(0);
  };
  const consume = (): void => {
    const line = row.subarray(1);
    unfilter(line, previous, row[0]!, bpp);
    for (let x = 0; x < width; x++) {
      const from = x * bpp, to = columns[x]! * 4, index = line[from]!;
      const [r, g, b, a] = kind === 3 ? [palette![index * 3] ?? 0, palette![index * 3 + 1] ?? 0, palette![index * 3 + 2] ?? 0, alpha?.[index] ?? 255]
        : kind === 0 || kind === 4 ? [index, index, index, kind === 4 ? line[from + 1]! : 255] : [index, line[from + 1]!, line[from + 2]!, kind === 6 ? line[from + 3]! : 255];
      sums[to]! += r * a; sums[to + 1]! += g * a; sums[to + 2]! += b * a; sums[to + 3]! += a; counts[columns[x]!]! += 1;
    }
    const shown = Math.floor(y * target.height / height);
    y += 1;
    if (y === height || Math.floor(y * target.height / height) !== shown) flush(shown);
    const spare = older; older = row; previous = line; row = spare; filled = 0;
  };
  const inflate = Readable.from(layout.data).pipe(createInflate());
  for await (const piece of inflate as AsyncIterable<Buffer>) {
    signal.throwIfAborted();
    for (let at = 0; at < piece.length && y < height;) {
      const size = Math.min(piece.length - at, row.length - filled);
      piece.copy(row, filled, at, at + size); filled += size; at += size;
      if (filled === row.length) consume();
    }
  }
  if (y < height) return undefined;
  const channels = transparent ? 4 : 3;
  const solid = transparent ? pixels : Buffer.from(Uint8Array.from({ length: target.width * target.height * 3 }, (_, at) => pixels[Math.floor(at / 3) * 4 + at % 3]!));
  return encodePng(target.width, target.height, solid, channels);
}
