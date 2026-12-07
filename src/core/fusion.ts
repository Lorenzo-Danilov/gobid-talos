import { resolveJevTransport } from "../fusion/jev.js";

export type FusionGateMode = "guard" | "auto";

export interface FusionConfig {
  readonly routes: readonly string[];
  readonly gate: FusionGateMode;
  readonly focus: boolean;
}

export const DEFAULT_FUSION: FusionConfig = Object.freeze({ routes: Object.freeze([]), gate: "guard", focus: true });

const QUALIFIED = /^[a-z0-9][a-z0-9._+-]*\/[a-z0-9][a-z0-9._+:/@-]*$/i;

function parseRoutes(value: unknown): string[] {
  const list = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : [];
  const out: string[] = [];
  for (const item of list) {
    const model = typeof item === "string" ? item.trim() : "";
    if (!model) continue;
    if (!QUALIFIED.test(model)) throw new Error(`Fusion route must be a qualified provider/model: ${model}`);
    if (!out.includes(model)) out.push(model);
  }
  if (out.length > 15) throw new Error("Fusion accepts at most 15 routes");
  return out;
}

export function parseFusion(value: unknown): FusionConfig | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === false) return null;
  if (value === true) return DEFAULT_FUSION;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Fusion configuration");
  const raw = value as Record<string, unknown>;
  const legacy = [raw["mainModel"], raw["workerModel"]].filter(item => typeof item === "string");
  const gate = raw["gate"] === undefined ? "guard" : raw["gate"];
  if (gate !== "guard" && gate !== "auto") throw new Error("Fusion gate must be guard or auto");
  return {
    routes: parseRoutes(raw["routes"] ?? legacy),
    gate,
    focus: raw["focus"] !== false,
  };
}

export function fusionFromEnv(env: NodeJS.ProcessEnv): FusionConfig | null | undefined {
  const flag = String(env["TALOS_FUSION"] ?? "").trim().toLowerCase();
  if (flag === "0" || flag === "false") return null;
  const routes = env["TALOS_FUSION_ROUTES"];
  const gate = env["TALOS_FUSION_GATE"];
  if (flag !== "1" && flag !== "true" && routes === undefined && gate === undefined) return undefined;
  return parseFusion({ routes: routes ?? [], ...(gate ? { gate } : {}) });
}

export type FusionAvailability =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "missing_openrouter" };

export function fusionAvailability(env: NodeJS.ProcessEnv): FusionAvailability {
  return resolveJevTransport(env) ? { ok: true } : { ok: false, reason: "missing_openrouter" };
}

export function fusionUnavailableMessage(reason: "missing_openrouter" | "not_entitled"): string {
  switch (reason) {
    case "missing_openrouter": return "Fusion needs an OpenRouter key: connect it with /login.";
    case "not_entitled": return "OpenRouter refused Jev (credits or model access); continuing without Fusion decisions.";
  }
}
