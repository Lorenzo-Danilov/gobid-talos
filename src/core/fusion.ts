import { resolveJevTransport } from "../fusion/jev.js";

export type FusionGateMode = "guard" | "auto";

export interface FusionConfig {
  readonly routes: readonly string[];
  readonly gate: FusionGateMode;
  readonly focus: boolean;
  readonly decisionModel?: string;
  readonly decisionKeyEnv?: string;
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

function parseDecisionModel(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const model = typeof value === "string" ? value.trim() : "";
  if (!QUALIFIED.test(model)) throw new Error(`Fusion decision model must be a qualified provider/model: ${String(value)}`);
  return model;
}

export function fusionDecisionEnv(fusion: FusionConfig, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const model = fusion.decisionModel && !String(env["TALOS_JEV_MODEL"] ?? "").trim() ? fusion.decisionModel : "";
  const key = fusion.decisionKeyEnv && !String(env["TALOS_JEV_API_KEY"] ?? "").trim() ? String(env[fusion.decisionKeyEnv] ?? "").trim() : "";
  if (!model && !key) return env;
  return { ...env, ...(model ? { TALOS_JEV_MODEL: model } : {}), ...(key ? { TALOS_JEV_API_KEY: key } : {}) };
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
  const decisionModel = parseDecisionModel(raw["decisionModel"]);
  return {
    routes: parseRoutes(raw["routes"] ?? legacy),
    gate,
    focus: raw["focus"] !== false,
    ...(decisionModel ? { decisionModel } : {}),
  };
}

export function fusionFromEnv(env: NodeJS.ProcessEnv): FusionConfig | null | undefined {
  const flag = String(env["TALOS_FUSION"] ?? "").trim().toLowerCase();
  if (flag === "0" || flag === "false") return null;
  const routes = env["TALOS_FUSION_ROUTES"];
  const gate = env["TALOS_FUSION_GATE"];
  const decisionModel = env["TALOS_FUSION_DECISION_MODEL"];
  if (flag !== "1" && flag !== "true" && routes === undefined && gate === undefined && decisionModel === undefined) return undefined;
  return parseFusion({ routes: routes ?? [], ...(gate ? { gate } : {}), ...(decisionModel ? { decisionModel } : {}) });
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
