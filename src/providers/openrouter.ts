import { offlineMode } from "../core/offline.js";
export interface OpenRouterModel {
  readonly id: string;
  readonly name?: string;
  readonly contextLength?: number;
  readonly promptPrice?: number;
  readonly completionPrice?: number;
  readonly isFree?: boolean;
}

const ENDPOINT = "https://openrouter.ai/api/v1/models";

let cache: readonly OpenRouterModel[] | null = null;
let inflight: Promise<readonly OpenRouterModel[]> | null = null;

function apiKey(env: NodeJS.ProcessEnv): string {
  return String(env["TALOS_OPENROUTER_API_KEY"] ?? env["OPENROUTER_API_KEY"] ?? "").trim();
}

function priceK(raw: unknown): number | undefined {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round(n * 1_000_000 * 100) / 100;
}

export function parseOpenRouterModels(payload: unknown): readonly OpenRouterModel[] {
  const data = (payload as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const out: OpenRouterModel[] = [];
  for (const raw of data) {
    const item = raw as Record<string, unknown>;
    const id = typeof item["id"] === "string" ? item["id"].trim() : "";
    if (!id) continue;
    const pricing = item["pricing"] as Record<string, unknown> | undefined;
    const ctx = Number(item["context_length"]);
    const promptPrice = priceK(pricing?.["prompt"]);
    const completionPrice = priceK(pricing?.["completion"]);
    const isFree = id.endsWith(":free") || (promptPrice === undefined && completionPrice === undefined);
    out.push({
      id,
      name: typeof item["name"] === "string" ? item["name"] : undefined,
      contextLength: Number.isFinite(ctx) && ctx > 0 ? ctx : undefined,
      promptPrice,
      completionPrice,
      isFree,
    });
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

export async function fetchOpenRouterModels(
  env: NodeJS.ProcessEnv = process.env,
  opts: { readonly force?: boolean; readonly timeoutMs?: number } = {},
): Promise<readonly OpenRouterModel[]> {
  if (offlineMode(env)) return cache ?? [];
  if (cache && !opts.force) return cache;
  if (inflight && !opts.force) return inflight;
  const run = (async (): Promise<readonly OpenRouterModel[]> => {
    const headers: Record<string, string> = { accept: "application/json" };
    const key = apiKey(env);
    if (key) headers["authorization"] = `Bearer ${key}`;
    headers["http-referer"] = "https://gobidgroup.dev";
    headers["x-title"] = "GobidGroup Talos";
    try {
      const res = await fetch(ENDPOINT, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
      });
      if (!res.ok) return cache ?? [];
      const models = parseOpenRouterModels(await res.json());
      if (models.length) cache = models;
      return cache ?? models;
    } catch {
      return cache ?? [];
    } finally {
      inflight = null;
    }
  })();
  inflight = run;
  return run;
}

export function openRouterDetail(model: OpenRouterModel): string {
  const parts: string[] = [];
  if (model.contextLength) {
    parts.push(model.contextLength >= 1000 ? `${Math.round(model.contextLength / 1000)}k ctx` : `${model.contextLength} ctx`);
  }
  if (model.promptPrice !== undefined || model.completionPrice !== undefined) {
    const usd = "$";
    parts.push(`${usd}${model.promptPrice ?? "?"}/${model.completionPrice ?? "?"} per 1M`);
  } else if (model.isFree) {
    parts.push("free");
  }
  return parts.join(" · ") || (model.name ?? "OpenRouter");
}

export function cachedOpenRouterModels(): readonly OpenRouterModel[] {
  return cache ?? [];
}

export function _resetOpenRouterCache(): void {
  cache = null;
  inflight = null;
}
