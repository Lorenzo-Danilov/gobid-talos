import { tr } from "./i18n.js";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, isAbsolute, join, resolve } from "node:path";
import type { ImagePart } from "../core/types.js";
import { isImageDataUri, isImagePath, parseImageDataUri, unquotePath } from "./images.js";
import { IMAGE_REF } from "./attachment-refs.js";

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
};

const PATH_NOTE = " (file: ";

export interface ImageRegistryOptions {
  readonly saveDir?: () => string | null;
}

export interface ImageAttachment {
  readonly index: number;
  readonly ref: string;
  readonly kind: "file" | "data";
  readonly path?: string;
  readonly bytes?: Buffer;
  readonly mime?: string;
  readonly label: string;
}

export function detectImageSource(
  raw: string,
  cwd: string,
): { kind: "data"; bytes: Buffer; mime: string } | { kind: "file"; path: string } | null {
  const s = raw.trim();
  if (!s) return null;
  if (isImageDataUri(s)) {
    const parsed = parseImageDataUri(s);
    return parsed ? { kind: "data", bytes: parsed.bytes, mime: parsed.mime } : null;
  }
  const candidate = unquotePath(s);
  if (!isImagePath(candidate)) return null;
  const abs = isAbsolute(candidate) ? candidate : resolve(cwd, candidate);
  try {
    if (existsSync(abs) && statSync(abs).isFile()) return { kind: "file", path: abs };
  } catch {
  }
  return null;
}

export class ImageRegistry {
  private readonly items: ImageAttachment[] = [];
  private seq = 0;

  constructor(private readonly options: ImageRegistryOptions = {}) {}

  addFile(path: string, label?: string): ImageAttachment {
    const index = ++this.seq;
    const att: ImageAttachment = {
      index,
      ref: `[Image #${index}]`,
      kind: "file",
      path,
      label: label || basename(path),
    };
    this.items.push(att);
    return att;
  }

  addData(bytes: Buffer, mime: string, label?: string): ImageAttachment {
    const index = ++this.seq;
    const path = this.persist(index, bytes, mime);
    const att: ImageAttachment = {
      index,
      ref: `[Image #${index}]`,
      kind: "data",
      bytes,
      mime,
      label: label || "incollata",
      ...(path ? { path } : {}),
    };
    this.items.push(att);
    return att;
  }

  add(src: { kind: "data"; bytes: Buffer; mime: string } | { kind: "file"; path: string }): ImageAttachment {
    return src.kind === "file" ? this.addFile(src.path) : this.addData(src.bytes, src.mime);
  }

  withPaths(text: string): string {
    return text.replace(new RegExp(IMAGE_REF, "gi"), (ref: string, id: string, offset: number) => {
      const path = this.get(Number(id))?.path;
      if (!path || text.startsWith(PATH_NOTE, offset + ref.length)) return ref;
      return `${ref}${PATH_NOTE}${path})`;
    });
  }

  private persist(index: number, bytes: Buffer, mime: string): string | undefined {
    const dir = this.options.saveDir?.();
    if (!dir) return undefined;
    const path = join(dir, `image-${index}-${randomUUID().slice(0, 8)}${EXT_BY_MIME[mime.toLowerCase()] ?? ".png"}`);
    try {
      writeFileSync(path, bytes, { mode: 0o600 });
      return path;
    } catch {
      return undefined;
    }
  }

  get(index: number): ImageAttachment | undefined {
    return this.items.find((a) => a.index === index);
  }

  resolveRef(ref: string): ImageAttachment | undefined {
    const m = new RegExp(IMAGE_REF, "i").exec(ref);
    return m ? this.get(Number(m[1])) : undefined;
  }

  all(): readonly ImageAttachment[] {
    return this.items;
  }

  imagePartsFor(text: string, opts: { maxTotalBytes?: number } = {}): readonly ImagePart[] {
    const maxTotal = opts.maxTotalBytes ?? 16 * 1024 * 1024;
    const parts: ImagePart[] = [];
    const seen = new Set<number>();
    let used = 0;
    for (const idx of findImageRefs(text)) {
      if (seen.has(idx)) continue;
      seen.add(idx);
      const att = this.get(idx);
      if (!att) throw new Error(tr("L'immagine #{p0} non c'è più in questa chat: incollala di nuovo.", "Image #{p0} is no longer in this chat: paste it again.", { p0: idx }));
      let bytes: Buffer | undefined;
      let mime = att.mime;
      if (att.kind === "data") {
        bytes = att.bytes;
      } else if (att.path) {
        try {
          bytes = readFileSync(att.path);
        } catch {
          throw new Error(tr("Non riesco a leggere {p0}: forse il file è stato spostato. Incolla di nuovo l'immagine.", "Cannot read {p0}: the file may have been moved. Paste the image again.", { p0: att.ref }));
        }
        mime = mime || MIME_BY_EXT[extname(att.path).toLowerCase()] || "image/png";
      }
      if (!bytes || !bytes.length) throw new Error(tr("{p0} è vuota: incolla di nuovo l'immagine.", "{p0} is empty: paste the image again.", { p0: att.ref }));
      if (used + bytes.length > maxTotal) throw new Error(tr("Le immagini superano {p0} MB in tutto: inviane meno o riducile.", "The images exceed {p0} MB in total: send fewer or make them smaller.", { p0: Math.round(maxTotal / 1024 / 1024) }));
      used += bytes.length;
      parts.push({
        type: "image",
        data: bytes.toString("base64"),
        mime: mime || "image/png",
        source: att.ref,
      });
    }
    return parts;
  }

  get count(): number {
    return this.items.length;
  }

  clear(): void {
    this.items.length = 0;
    this.seq = 0;
  }
}

function basename(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

export function findImageRefs(text: string): number[] {
  const out: number[] = [];
  const re = new RegExp(IMAGE_REF, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(Number(m[1]));
  return out;
}

export function imageTokenSpanAt(
  text: string,
  cursor: number,
): { start: number; end: number; index: number } | null {
  const re = new RegExp(IMAGE_REF, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (cursor > start && cursor <= end) return { start, end, index: Number(m[1]) };
  }
  return null;
}
