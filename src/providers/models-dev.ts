import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { talosConfigDir } from "../core/env-paths.js";
import { offlineMode } from "../core/offline.js";
import { ModelCatalog, parseModelCatalog, type CatalogModel } from "./model-catalog.js";
import { withModelSettings } from "./model-settings.js";
import { readSplitCatalog, writeSplitCatalog } from "./models-dev-split.js";

const MAX_BYTES = 24 * 1024 * 1024;
const TTL = 24 * 60 * 60 * 1000;
const NO_CATALOG = new ModelCatalog();
const states = new Map<string, { catalog: ModelCatalog; fetchedAt: number; retryAt: number; pending?: Promise<ModelCatalog> }>();
function modelsDevCachePath(env: NodeJS.ProcessEnv): string { return resolve(talosConfigDir(env), "cache", "models.dev.json"); }
function stateFor(env: NodeJS.ProcessEnv) {
  const path = modelsDevCachePath(env);
  let state = states.get(path);
  if (state) return state;
  state = { catalog: new ModelCatalog(), fetchedAt: 0, retryAt: 0 };
  const split = readSplitCatalog(path);
  if (split) state = { catalog: split.catalog, fetchedAt: split.fetchedAt, retryAt: 0 };
  else try {
    if (statSync(path).size <= MAX_BYTES) {
      const saved = JSON.parse(readFileSync(path, "utf8"));
      const catalog = parseModelCatalog(saved.data);
      if (catalog.hasModels()) {
        state = { catalog, fetchedAt: Number(saved.fetchedAt) || 0, retryAt: 0 };
        try { writeSplitCatalog(path, saved.data, state.fetchedAt); } catch { }
      }
    }
  } catch { }
  states.set(path, state);
  return state;
}

export function _resetModelsDevCache(): void {
  states.clear();
}

export function cachedModelCatalog(env: NodeJS.ProcessEnv = process.env): ModelCatalog {
  return withModelSettings(env["TALOS_MODELS_DEV"] === "0" ? NO_CATALOG : stateFor(env).catalog, env);
}
export function modelCapabilities(model: string, env: NodeJS.ProcessEnv = process.env): CatalogModel | undefined {
  return cachedModelCatalog(env).get(model);
}

interface CatalogLoad { readonly force?: boolean; readonly timeoutMs?: number; readonly fetch?: typeof fetch; readonly now?: number }

export async function loadModelsDev(env: NodeJS.ProcessEnv = process.env, opts: CatalogLoad = {}): Promise<ModelCatalog> {
  return withModelSettings(await publishedCatalog(env, opts), env);
}

export async function publishedCatalog(env: NodeJS.ProcessEnv, opts: CatalogLoad = {}): Promise<ModelCatalog> {
  if (env["TALOS_MODELS_DEV"] === "0") return NO_CATALOG;
  const state = stateFor(env), now = opts.now ?? Date.now();
  if (offlineMode(env)) return state.catalog;
  if (state.pending) return state.pending;
  if (!opts.force && (now < state.retryAt || (state.fetchedAt > 0 && now - state.fetchedAt < TTL))) return state.catalog;
  const run = async (): Promise<ModelCatalog> => {
    let temp: string | undefined;
    try {
      const response = await (opts.fetch ?? fetch)("https://models.dev/api.json", {
        signal: AbortSignal.timeout(opts.timeoutMs ?? 5000), headers: { accept: "application/json" },
      });
      if (!response.ok || !response.body) throw new Error("catalog unavailable");
      const reader = response.body.getReader(), chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX_BYTES - 1024) throw new Error("catalog too large");
          chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const catalog = parseModelCatalog(data);
      if (!catalog.hasModels()) throw new Error("empty catalog");
      state.catalog = catalog;
      state.fetchedAt = now;
      state.retryAt = 0;
      const path = modelsDevCachePath(env);
      mkdirSync(dirname(path), { recursive: true });
      temp = `${path}.${randomUUID()}.tmp`;
      writeFileSync(temp, JSON.stringify({ fetchedAt: now, data }), { encoding: "utf8", mode: 0o600 });
      renameSync(temp, path);
      temp = undefined;
      try { writeSplitCatalog(path, data, now); } catch { }
    } catch {
      state.retryAt = now + 5 * 60 * 1000;
    } finally {
      if (temp) try { unlinkSync(temp); } catch { }
      state.pending = undefined;
    }
    return state.catalog;
  };
  state.pending = run();
  return state.pending;
}
