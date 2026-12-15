import { inflateSync } from "node:zlib";

const signature = "89504e470d0a1a0a";
const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc(data: Buffer): number {
  let value = 0xffffffff;
  for (const byte of data) value = crcTable[(value ^ byte) & 255]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
const invalidPng = (): never => { throw new Error("PNG mod non valido o oltre i limiti"); };
const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c, aa = Math.abs(p - a), bb = Math.abs(p - b), cc = Math.abs(p - c);
  return aa <= bb && aa <= cc ? a : bb <= cc ? b : c;
};

export function decodeModPng(png: Buffer): { width: number; height: number; rgba: Buffer } {
  if (png.length > 2 * 1024 * 1024 || png.subarray(0, 8).toString("hex") !== signature) invalidPng();
  let width = 0, height = 0, depth = 0, kind = 0, interlace = 0, ended = false, dataEnded = false;
  let palette: Buffer | undefined, transparency: Buffer | undefined;
  const chunks: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    if (at + 12 > png.length || ended) invalidPng();
    const size = png.readUInt32BE(at), end = at + 12 + size;
    if (end > png.length) invalidPng();
    const name = png.toString("ascii", at + 4, at + 8), body = png.subarray(at + 8, end - 4);
    if (!/^[A-Za-z]{4}$/.test(name) || crc(png.subarray(at + 4, end - 4)) !== png.readUInt32BE(end - 4)) invalidPng();
    if (at === 8 && name !== "IHDR") invalidPng();
    if (name === "IHDR") {
      if (width || size !== 13) invalidPng();
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      depth = body[8]!; kind = body[9]!; interlace = body[12]!;
      const depths: Record<number, readonly number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (!width || !height || width > 2048 || height > 2048 || !depths[kind]?.includes(depth)
        || body[10] !== 0 || body[11] !== 0 || interlace > 1) invalidPng();
    } else if (name === "PLTE") {
      if (palette || chunks.length || !size || size % 3 || size > 768 || kind === 0 || kind === 4) invalidPng();
      palette = body;
    } else if (name === "tRNS") {
      if (transparency || chunks.length || ![0, 2, 3].includes(kind)) invalidPng();
      if (kind === 0 && size !== 2 || kind === 2 && size !== 6 || kind === 3 && (!palette || size > palette.length / 3)) invalidPng();
      transparency = body;
    } else if (name === "IDAT") {
      if (dataEnded || kind === 3 && !palette) invalidPng();
      chunks.push(body);
    } else if (name === "IEND") {
      if (size || !chunks.length) invalidPng();
      ended = true;
    } else {
      if (name[0] === name[0]!.toUpperCase()) invalidPng();
      if (chunks.length) dataEnded = true;
    }
    at = end;
  }
  if (!ended) invalidPng();
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[kind]!;
  const passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const layouts = passes.map(([x, y, dx, dy]) => {
    const columns = Math.max(0, Math.ceil((width - x!) / dx!)), rows = Math.max(0, Math.ceil((height - y!) / dy!));
    return { x: x!, y: y!, dx: dx!, dy: dy!, columns, rows, stride: Math.ceil(columns * channels * depth / 8) };
  });
  const expected = layouts.reduce((sum, pass) => sum + (pass.columns ? (pass.stride + 1) * pass.rows : 0), 0);
  const raw = inflateSync(Buffer.concat(chunks), { maxOutputLength: expected });
  if (raw.length !== expected) invalidPng();
  const rgba = Buffer.alloc(width * height * 4), bpp = Math.max(1, Math.ceil(channels * depth / 8));
  let cursor = 0;
  for (const pass of layouts) {
    if (!pass.columns || !pass.rows) continue;
    let previous = Buffer.alloc(pass.stride);
    for (let y = 0; y < pass.rows; y++) {
      const filter = raw[cursor++]!;
      if (filter > 4) invalidPng();
      const row = Buffer.from(raw.subarray(cursor, cursor + pass.stride)); cursor += pass.stride;
      for (let byte = 0; byte < row.length; byte++) {
        const a = byte >= bpp ? row[byte - bpp]! : 0, b = previous[byte]!, c = byte >= bpp ? previous[byte - bpp]! : 0;
        row[byte] = (row[byte]! + (filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a + b) / 2) : filter === 4 ? paeth(a, b, c) : 0)) & 255;
      }
      const sample = (index: number): number => depth === 16 ? row.readUInt16BE(index * 2)
        : depth === 8 ? row[index]! : (row[Math.floor(index * depth / 8)]! >>> (8 - depth - index * depth % 8)) & ((1 << depth) - 1);
      const scale = (value: number): number => Math.round(value * 255 / (depth === 16 ? 65535 : (1 << depth) - 1));
      for (let x = 0; x < pass.columns; x++) {
        const values = Array.from({ length: channels }, (_, channel) => sample(x * channels + channel));
        const at = ((pass.y + y * pass.dy) * width + pass.x + x * pass.dx) * 4;
        let r: number, g: number, b: number, a = 255;
        if (kind === 3) {
          const index = values[0]!; if (!palette || index * 3 + 2 >= palette.length) invalidPng();
          r = palette![index * 3]!; g = palette![index * 3 + 1]!; b = palette![index * 3 + 2]!; a = transparency?.[index] ?? 255;
        } else if (kind === 0 || kind === 4) {
          r = g = b = scale(values[0]!);
          if (kind === 4) a = scale(values[1]!);
          else if (transparency && values[0] === transparency.readUInt16BE(0)) a = 0;
        } else {
          [r, g, b] = values.slice(0, 3).map(scale) as [number, number, number];
          if (kind === 6) a = scale(values[3]!);
          else if (transparency && values.slice(0, 3).every((value, index) => value === transparency!.readUInt16BE(index * 2))) a = 0;
        }
        rgba.set([r, g, b, a], at);
      }
      previous = row;
    }
  }
  return { width, height, rgba };
}
