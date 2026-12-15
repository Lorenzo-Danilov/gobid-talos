import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { newId } from "./crypto.js";
import { HttpError, type Asset, type AssetKind } from "./types.js";
import type { AssetEvent, AssetEventSink, AssetEventType } from "./asset-events.js";

type AssetEntry =
  | (Asset & { readonly op?: "upsert" })
  | { readonly op: "delete"; readonly id: string };

function isAssetDelete(e: AssetEntry): e is { op: "delete"; id: string } {
  return (e as { op?: string }).op === "delete";
}

const MAX_BLOB_BYTES = 10 * 1024 * 1024;
const MAX_SNIPPET_BYTES = 256 * 1024;

export interface CreateAssetInput {
  readonly kind: AssetKind;
  readonly name: string;
  readonly mime?: string;
  readonly data?: Buffer;
  readonly snippet?: string;
  readonly description?: string;
}

export class AssetStore {
  private readonly byId = new Map<string, Asset>();
  private readonly versions = new Map<string, string[]>();

  private constructor(
    private readonly file: string,
    private readonly blobDir: string,
    private readonly sink?: AssetEventSink,
  ) {}

  static open(dataDir: string, sink?: AssetEventSink): AssetStore {
    const assetsDir = join(dataDir, "assets");
    const blobDir = join(assetsDir, "blobs");
    mkdirSync(blobDir, { recursive: true });
    const store = new AssetStore(join(assetsDir, "assets.jsonl"), blobDir, sink);
    if (existsSync(store.file)) {
      const raw = readFileSync(store.file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const e = JSON.parse(line) as AssetEntry;
          if (isAssetDelete(e)) store.byId.delete(e.id);
          else store.byId.set(e.id, assetOf(e as Asset & { op?: string }));
        } catch { }
      }
    }
    return store;
  }

  create(visionId: string, userId: string, input: CreateAssetInput, taskId?: string): Asset {
    const name = input.name.trim();
    if (!name) throw new HttpError(400, "nome asset mancante", "invalid_field");
    if (!visionId.trim()) throw new HttpError(400, "visionId mancante", "invalid_field");

    const id = newId("asset");
    const now = Date.now();

    if (input.kind === "snippet") {
      const snippet = input.snippet ?? "";
      if (Buffer.byteLength(snippet, "utf8") > MAX_SNIPPET_BYTES) {
        throw new HttpError(413, "snippet troppo grande", "payload_too_large");
      }
      const asset: Asset = {
        id,
        visionId,
        userId,
        kind: "snippet",
        name: name.slice(0, 200),
        mime: input.mime ?? "text/plain",
        size: Buffer.byteLength(snippet, "utf8"),
        snippet,
        ...(input.description ? { description: input.description.slice(0, 1000) } : {}),
        createdAt: now,
      };
      this.persist(asset);
      this.emit("asset.uploaded", asset, now, taskId ? { taskId, relation: "appartiene" } : {});
      return asset;
    }

    const data = input.data ?? Buffer.alloc(0);
    if (data.length > MAX_BLOB_BYTES) {
      throw new HttpError(413, "asset troppo grande", "payload_too_large");
    }
    writeFileSync(this.blobPath(id), data);
    const asset: Asset = {
      id,
      visionId,
      userId,
      kind: input.kind,
      name: name.slice(0, 200),
      mime: input.mime ?? "application/octet-stream",
      size: data.length,
      ...(input.description ? { description: input.description.slice(0, 1000) } : {}),
      createdAt: now,
    };
    this.persist(asset);
    this.emit("asset.uploaded", asset, now, taskId ? { taskId, relation: "appartiene" } : {});
    return asset;
  }

  linkToTask(id: string, userId: string, taskId: string, relation = "allegato"): Asset {
    const asset = this.require(id, userId);
    if (!taskId.trim()) throw new HttpError(400, "taskId mancante", "invalid_field");
    this.emit("asset.linked", asset, Date.now(), { taskId, relation });
    return asset;
  }

  recordAnalysis(id: string, userId: string, analysis: string, taskId?: string): Asset {
    const asset = this.require(id, userId);
    const text = analysis.trim();
    if (!text) throw new HttpError(400, "analisi vuota", "invalid_field");
    this.emit("asset.analyzed", asset, Date.now(), {
      analysis: text,
      ...(taskId ? { taskId } : {}),
    });
    return asset;
  }

  addVersion(id: string, userId: string, version: string, note?: string): Asset {
    const asset = this.require(id, userId);
    const v = version.trim();
    if (!v) throw new HttpError(400, "versione mancante", "invalid_field");
    const list = this.versions.get(id) ?? [];
    this.versions.set(id, [...list, v]);
    this.emit("asset.versioned", asset, Date.now(), { version: v, ...(note ? { note } : {}) });
    return asset;
  }

  versionsOf(id: string, userId: string): readonly string[] {
    this.require(id, userId);
    return this.versions.get(id) ?? [];
  }

  listFor(visionId: string, userId: string): Asset[] {
    return [...this.byId.values()]
      .filter((a) => a.visionId === visionId && a.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }

  require(id: string, userId: string): Asset {
    const asset = this.byId.get(id);
    if (!asset) throw new HttpError(404, "asset non trovato", "not_found");
    if (asset.userId !== userId) throw new HttpError(403, "accesso negato", "forbidden");
    return asset;
  }

  readBlob(id: string, userId: string): Buffer {
    const asset = this.require(id, userId);
    if (asset.kind === "snippet") {
      throw new HttpError(400, "lo snippet non ha un blob: usa i metadati", "no_blob");
    }
    const path = this.blobPath(id);
    if (!existsSync(path)) throw new HttpError(404, "blob non trovato", "not_found");
    return readFileSync(path);
  }

  delete(id: string, userId: string): void {
    const asset = this.require(id, userId);
    this.byId.delete(id);
    if (asset.kind !== "snippet") {
      const path = this.blobPath(id);
      if (existsSync(path)) rmSync(path, { force: true });
    }
    appendFileSync(this.file, JSON.stringify({ op: "delete", id }) + "\n", "utf8");
  }

  private blobPath(id: string): string {
    return join(this.blobDir, id);
  }

  private persist(asset: Asset): void {
    this.byId.set(asset.id, asset);
    appendFileSync(this.file, JSON.stringify({ ...asset, op: "upsert" }) + "\n", "utf8");
  }

  private emit(
    type: AssetEventType,
    asset: Asset,
    at: number,
    extra: Pick<AssetEvent, "taskId" | "relation" | "analysis" | "version" | "note">,
  ): void {
    if (!this.sink) return;
    try {
      this.sink.emit({ type, asset, at, ...extra });
    } catch {
    }
  }
}

function assetOf(e: Asset & { op?: string }): Asset {
  const { op, ...asset } = e as Asset & { op?: string };
  void op;
  return asset;
}
