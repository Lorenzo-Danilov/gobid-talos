import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export const DEFAULT_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
const FILE_PREFIX = "tmpimg_";

const EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
  "image/tiff": "tiff",
};

export interface TempImageStoreOptions {
  readonly dir?: string;
  readonly ttlMs?: number;
  readonly maxBytes?: number;
  readonly sweepIntervalMs?: number;
  readonly now?: () => number;
}

export interface StoreInput {
  readonly mime?: string;
  readonly ttlMs?: number;
}

export interface TempImageRef {
  readonly id: string;
  readonly path: string;
  readonly size: number;
  readonly mime: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export class TempStorageError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "TempStorageError";
  }
}

function extForMime(mime: string | undefined): string {
  if (!mime) return "bin";
  return EXT_BY_MIME[mime.toLowerCase()] ?? "bin";
}

export class TempImageStore {
  private readonly byId = new Map<string, TempImageRef>();
  private sweeper: ReturnType<typeof setInterval> | null = null;

  private constructor(
    private readonly dir: string,
    private readonly ttlMs: number,
    private readonly maxBytes: number,
    private readonly now: () => number,
  ) {}

  static open(opts: TempImageStoreOptions = {}): TempImageStore {
    const dir = opts.dir ?? join(tmpdir(), "talos-temp-images");
    mkdirSync(dir, { recursive: true });
    const store = new TempImageStore(
      dir,
      opts.ttlMs && opts.ttlMs > 0 ? opts.ttlMs : DEFAULT_TTL_MS,
      opts.maxBytes && opts.maxBytes > 0 ? opts.maxBytes : DEFAULT_MAX_BYTES,
      opts.now ?? Date.now,
    );
    if (opts.sweepIntervalMs && opts.sweepIntervalMs > 0) {
      store.startSweeper(opts.sweepIntervalMs);
    }
    return store;
  }

  store(bytes: Buffer | Uint8Array, input: StoreInput = {}): TempImageRef {
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (data.length === 0) {
      throw new TempStorageError("nessun byte da salvare", "empty");
    }
    if (data.length > this.maxBytes) {
      throw new TempStorageError("immagine troppo grande", "payload_too_large");
    }

    const id = randomUUID().replace(/-/g, "");
    const mime = input.mime ?? "application/octet-stream";
    const ext = extForMime(input.mime);
    const path = join(this.dir, `${FILE_PREFIX}${id}.${ext}`);
    const now = this.now();
    const ttl = input.ttlMs && input.ttlMs > 0 ? input.ttlMs : this.ttlMs;

    writeFileSync(path, data);

    const ref: TempImageRef = {
      id,
      path,
      size: data.length,
      mime,
      createdAt: now,
      expiresAt: now + ttl,
    };
    this.byId.set(id, ref);
    return { ...ref };
  }

  getPath(id: string): string | null {
    const ref = this.resolveLive(id);
    return ref ? ref.path : null;
  }

  get(id: string): TempImageRef | null {
    const ref = this.resolveLive(id);
    return ref ? { ...ref } : null;
  }

  read(id: string): Buffer {
    const ref = this.resolveLive(id);
    if (!ref) throw new TempStorageError("file temporaneo non trovato o scaduto", "not_found");
    return readFileSync(ref.path);
  }

  delete(id: string): boolean {
    const ref = this.byId.get(id);
    this.byId.delete(id);
    if (ref && existsSync(ref.path)) rmSync(ref.path, { force: true });
    return ref !== undefined;
  }

  sweep(): number {
    const now = this.now();
    let removed = 0;
    for (const [id, ref] of this.byId) {
      if (ref.expiresAt <= now) {
        this.byId.delete(id);
        if (existsSync(ref.path)) rmSync(ref.path, { force: true });
        removed += 1;
      }
    }
    return removed;
  }

  clear(): number {
    let removed = 0;
    for (const ref of this.byId.values()) {
      if (existsSync(ref.path)) {
        rmSync(ref.path, { force: true });
        removed += 1;
      }
    }
    this.byId.clear();
    if (existsSync(this.dir)) {
      for (const name of readdirSync(this.dir)) {
        if (name.startsWith(FILE_PREFIX)) {
          rmSync(join(this.dir, name), { force: true });
          removed += 1;
        }
      }
    }
    return removed;
  }

  get size(): number {
    return this.byId.size;
  }

  startSweeper(intervalMs: number): void {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => this.sweep(), intervalMs);
    if (typeof this.sweeper.unref === "function") this.sweeper.unref();
  }

  stopSweeper(): void {
    if (this.sweeper) {
      clearInterval(this.sweeper);
      this.sweeper = null;
    }
  }

  private resolveLive(id: string): TempImageRef | undefined {
    const ref = this.byId.get(id);
    if (!ref) return undefined;
    if (ref.expiresAt <= this.now() || !existsSync(ref.path)) {
      this.byId.delete(id);
      if (existsSync(ref.path)) rmSync(ref.path, { force: true });
      return undefined;
    }
    return ref;
  }
}
