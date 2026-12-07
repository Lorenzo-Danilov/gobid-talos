// Adapter verso i prerequisiti reali: vision-schema e asset-store.
//
// CONFINE: UNICO punto in cui l'estensione UI conosce le API dei vassalli.
// Allineato ai contratti annunciati:
//   - vision-schema (src/gobidgroup/vision.ts): createVision, validateVision,
//     visionToJSON/visionFromJSON, GobidGroupVisionStore. Forma canonica Vision
//     con goal/value.statement/features[priority core|important|optional]/readiness.
//   - asset-store (src/backend/assets.ts + REST): POST /api/visions/:visionId/assets,
//     GET list, DELETE /api/assets/:id. visionId === taskId.
//
// L'import del modulo canonico e' DINAMICO e tollerante: se il file non e'
// ancora presente nel worktree corrente si usa un fallback locale equivalente,
// cosi' l'estensione resta sempre funzionante.

import type { VisionDraft, VisionAssetRef } from "./types.js";
import type { AssetUploader } from "./ui.js";
import { noopUploader } from "./ui.js";
import { serializeVision, deserializeVision } from "./form.js";
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// --- Forma canonica attesa da vision-schema (duck-typed) ----------------------

type CorePriority = "core" | "important" | "optional";

interface CanonicalVisionApi {
  createVision(draft: {
    taskId: string;
    goal: string;
    value: { statement: string; beneficiary?: string; metric?: string };
    features: { title: string; description?: string; priority?: CorePriority }[];
    readiness?: { text: string; met?: boolean }[];
  }): unknown;
  validateVision(v: unknown): { field?: string; message?: string }[];
  visionToJSON(v: unknown): string;
  visionFromJSON(json: string): unknown;
  // Store su file <sessionId>.vision.json
  GobidGroupVisionStore: {
    open(sessionDir: string, sessionId: string): {
      set(v: unknown): unknown;
      get(taskId: string): unknown | undefined;
    };
  };
}

async function resolveVisionSchema(): Promise<CanonicalVisionApi | null> {
  // Path annunciato dal vassallo vision-schema (relativo a questo file, dopo il
  // merge: .talos/extensions/vision -> src/gobidgroup/vision.js).
  const candidates = [
    "../../../src/gobidgroup/vision.js",
    "../gobidgroup/vision.js",
    "../vision-schema/index.js",
  ];
  for (const spec of candidates) {
    try {
      const mod = (await import(spec)) as Record<string, unknown>;
      if (typeof mod.createVision === "function" && typeof mod.validateVision === "function") {
        return mod as unknown as CanonicalVisionApi;
      }
    } catch {
      // assente: prossimo candidato
    }
  }
  return null;
}

// Converte il draft UI nella forma accettata da createVision.
function toCanonicalInput(v: VisionDraft) {
  const prio = (n: number | undefined): CorePriority =>
    n === undefined ? "core" : n <= 1 ? "core" : n === 2 ? "important" : "optional";
  return {
    taskId: v.taskId,
    goal: v.finalGoal,
    value: { statement: v.value },
    features: v.features.map((f) => ({
      title: f.title,
      description: f.description,
      priority: prio(f.priority),
    })),
    readiness: [] as { text: string; met?: boolean }[],
  };
}

// --- Persistenza Vision -------------------------------------------------------

export interface VisionPersistence {
  save(draft: VisionDraft): Promise<{ ok: boolean; id?: string; errors?: string[] }>;
  load(taskId: string): Promise<VisionDraft | null>;
}

export interface VisionPersistenceOptions {
  readonly sessionDir?: string;
  readonly sessionId?: string;
  readonly draftDir?: string;
}

function localPath(taskId: string, root = join(".talos", "vision")): string {
  const dir = root;
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const safe = taskId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return join(dir, `${safe}.json`);
}

function localPersistenceFor(root?: string): VisionPersistence {
  return {
    async save(draft) {
      writeFileSync(localPath(draft.taskId, root), serializeVision(draft), "utf8");
      return { ok: true, id: draft.taskId };
    },
    async load(taskId) {
      const p = localPath(taskId, root);
      if (!existsSync(p)) return null;
      return deserializeVision(readFileSync(p, "utf8"));
    },
  };
}

const localPersistence: VisionPersistence = localPersistenceFor();

export async function makeVisionPersistence(opts: VisionPersistenceOptions = {}): Promise<VisionPersistence> {
  const draftPersistence = localPersistenceFor(opts.draftDir);
  const schema = await resolveVisionSchema();
  if (!schema) return draftPersistence;
  // Usa lo store canonico; valida prima di salvare.
  const sessionDir = opts.sessionDir ?? process.env.TALOS_SESSION_DIR ?? join(".talos", "sessions");
  const sessionId = opts.sessionId ?? process.env.TALOS_SESSION_ID ?? "vision";
  const store = schema.GobidGroupVisionStore.open(sessionDir, sessionId);
  return {
    async save(draft) {
      const canonical = schema.createVision(toCanonicalInput(draft));
      const issues = schema.validateVision(canonical);
      if (issues.length) {
        return { ok: false, errors: issues.map((i) => i.message ?? String(i.field ?? "errore")) };
      }
      store.set(canonical);
      // Persisti anche una copia locale del draft UI per ricostruire i campi
      // non canonici (es. asset source) senza perdere il round-trip.
      await draftPersistence.save(draft);
      return { ok: true, id: draft.taskId };
    },
    async load(taskId) {
      // Preferisci il draft UI locale (ricchezza dei campi); ricade sul canonico.
      const local = await draftPersistence.load(taskId);
      if (local) return local;
      const canonical = store.get(taskId);
      if (!canonical) return null;
      return canonicalToDraft(canonical, taskId);
    },
  };
}

function canonicalToDraft(canonical: unknown, taskId: string): VisionDraft {
  const c = canonical as Record<string, unknown>;
  const value = (c.value ?? {}) as Record<string, unknown>;
  const feats = Array.isArray(c.features) ? (c.features as Record<string, unknown>[]) : [];
  const prioNum = (p: unknown): number =>
    p === "core" ? 1 : p === "important" ? 2 : p === "optional" ? 3 : 1;
  return {
    taskId: typeof c.taskId === "string" ? c.taskId : taskId,
    title: typeof c.goal === "string" ? c.goal.slice(0, 60) : "",
    finalGoal: typeof c.goal === "string" ? c.goal : "",
    value: typeof value.statement === "string" ? value.statement : "",
    features: feats.map((f) => ({
      id: typeof f.id === "string" ? f.id : `feat-${Math.random().toString(36).slice(2)}`,
      title: typeof f.title === "string" ? f.title : "",
      description: typeof f.description === "string" ? f.description : undefined,
      priority: prioNum(f.priority),
    })),
    assets: [],
    createdAt: typeof c.createdAt === "string" ? c.createdAt : undefined,
    updatedAt: typeof c.updatedAt === "string" ? c.updatedAt : undefined,
  };
}

// --- asset-store (REST) -------------------------------------------------------

// asset-store espone HTTP, non un modulo importabile. La UI carica gli asset
// di esempio via fetch verso l'API REST. La config e' iniettabile via env per
// non accoppiarsi a un host fisso; in assenza si usa il fallback locale.
export interface AssetStoreConfig {
  // Base URL del backend, es. http://localhost:8787
  readonly baseUrl?: string;
  // Header di autenticazione/ownership (es. { Authorization: "Bearer ..." }).
  readonly headers?: Readonly<Record<string, string>>;
}

function assetStoreConfigFromEnv(): AssetStoreConfig {
  const baseUrl = process.env.GOBIDGROUP_ASSET_STORE_URL || process.env.TALOS_BACKEND_URL;
  const token = process.env.GOBIDGROUP_ASSET_STORE_TOKEN;
  return {
    baseUrl: baseUrl || undefined,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  };
}

function guessMime(name: string): string | undefined {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    svg: "image/svg+xml",
    pdf: "application/pdf",
    md: "text/markdown",
    txt: "text/plain",
    json: "application/json",
  };
  return map[ext];
}

function assetKindFromMime(mime: string | undefined): "image" | "file" {
  return mime?.startsWith("image/") ? "image" : "file";
}

// Costruisce un uploader che POSTa il file a
// /api/visions/:visionId/assets (body binario + header X-Asset-*).
// visionId === taskId (contratto asset-store). Ricade su noopUploader se
// manca la config o il file sorgente non e' leggibile.
export async function makeAssetUploader(config?: AssetStoreConfig): Promise<AssetUploader> {
  const cfg = { ...assetStoreConfigFromEnv(), ...config };
  if (!cfg.baseUrl) return noopUploader;
  const base = cfg.baseUrl.replace(/\/$/, "");
  return {
    async upload(source: string, taskId: string): Promise<VisionAssetRef> {
      // Solo file locali leggibili: altrimenti delega al noop (ref senza upload).
      if (!existsSync(source)) return noopUploader.upload(source, taskId);
      const name = source.split(/[\\/]/).pop() || source;
      const mime = guessMime(name);
      const kind = assetKindFromMime(mime);
      const data = readFileSync(source);
      const res = await fetch(`${base}/api/visions/${encodeURIComponent(taskId)}/assets`, {
        method: "POST",
        headers: {
          ...(cfg.headers ?? {}),
          "Content-Type": mime ?? "application/octet-stream",
          "X-Asset-Kind": kind,
          "X-Asset-Name": name,
        },
        body: new Uint8Array(data),
      });
      if (!res.ok) {
        throw new Error(`asset-store ${res.status}: ${await res.text().catch(() => res.statusText)}`);
      }
      const j = (await res.json()) as { id: string; name?: string; mime?: string; size?: number };
      return {
        id: j.id,
        name: j.name ?? name,
        mime: j.mime ?? mime,
        size: j.size ?? data.length,
        source,
      };
    },
  };
}
