import { loadVibeProfiles } from "./vibe-profiles.js";
import type { BudgetPolicy } from "../gobidgroup/budget-allocator.js";
import type { ScoreWeights, TierThresholds } from "../gobidgroup/context-scorer.js";

export const VIBE_MODE_IDS = ["classic"] as const;
export type VibeModeId = "classic" | `custom-${string}`;
export type VibeModeSelection = VibeModeId | "auto";
const LEGACY_MODES = new Set(["flow", "architect", "debug", "refactor", "test", "review", "ui", "ship", "migrate", "incident", "research", "security", "performance", "swarm", "ultracheck"]);

export interface VibeModeContextRecipe {
  readonly totalTokens: number;
  readonly policy: BudgetPolicy;
  readonly weights: ScoreWeights;
  readonly thresholds: TierThresholds;
  readonly focusTerms: readonly string[];
  readonly proofChains: boolean;
}

export interface VibeModeSpec {
  readonly id: VibeModeId;
  readonly label: string;
  readonly summary: string;
  readonly firstMove: string;
  readonly operatingRules: readonly string[];
  readonly completionGates: readonly string[];
  readonly signals: ReadonlyArray<{ readonly phrase: string; readonly weight: number }>;
  readonly context: VibeModeContextRecipe;
}

export interface VibeModeRoute {
  readonly requested: VibeModeSelection;
  readonly resolved: VibeModeId;
  readonly confidence: number;
  readonly reasons: readonly string[];
}

const BALANCED_POLICY: BudgetPolicy = {
  system: 0.06,
  mission: 0.09,
  vision: 0.1,
  memory: 0.16,
  evidence: 0.3,
  recall: 0.12,
  tool: 0.13,
  tail: 0.04,
};

const BASE_WEIGHTS: ScoreWeights = {
  relevance: 1,
  dependency: 0.8,
  trust: 0.65,
  freshness: 0.55,
  novelty: 0.4,
  conflictRisk: 1,
  tokenCost: 0.3,
};

const DEFAULT_THRESHOLDS: TierThresholds = { high: 1.2, mid: 0.5 };

function recipe(
  totalTokens: number,
  policy: BudgetPolicy,
  weights: ScoreWeights,
  focusTerms: readonly string[],
  proofChains = false,
  thresholds: TierThresholds = DEFAULT_THRESHOLDS,
): VibeModeContextRecipe {
  return { totalTokens, policy, weights, thresholds, focusTerms, proofChains };
}

const MODES: Readonly<Record<"classic", VibeModeSpec>> = {
  classic: {
    id: "classic",
    label: "Classic",
    summary: "Comportamento Talos essenziale, senza una procedura specializzata.",
    firstMove: "Comprendi la richiesta e scegli la prossima azione minima utile.",
    operatingRules: ["Usa le primitive del repository", "Mantieni il cambiamento proporzionato alla richiesta"],
    completionGates: ["Risultato richiesto consegnato", "Verifica proporzionata al rischio"],
    signals: [],
    context: recipe(3_000, BALANCED_POLICY, BASE_WEIGHTS, []),
  },
};

export function parseVibeMode(value: unknown): VibeModeSelection | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "auto" || LEGACY_MODES.has(normalized)) return "classic";
  if (normalized === "classic" || /^custom-[a-z0-9][a-z0-9-]{0,50}$/.test(normalized)) return normalized as VibeModeId;
  return undefined;
}

export function vibeModeSpec(id: VibeModeId, env: NodeJS.ProcessEnv = process.env): VibeModeSpec {
  const custom = id.startsWith("custom-") ? loadVibeProfiles(env).find(profile => profile.id === id) : undefined;
  if (!custom) return MODES.classic;
  return { ...MODES.classic, id: custom.id, label: custom.label, summary: custom.summary,
    operatingRules: custom.instructions.split(/\n/).map(line => line.trim()).filter(Boolean),
    completionGates: custom.checks ? custom.checks.split(/\n/).map(line => line.trim()).filter(Boolean) : MODES.classic.completionGates };
}

export function listVibeModes(env: NodeJS.ProcessEnv = process.env): readonly VibeModeSpec[] {
  return [MODES.classic, ...loadVibeProfiles(env).map(profile => vibeModeSpec(profile.id, env))];
}

export function isContinuationText(value: string): boolean {
  const text = value.trim().toLowerCase().replace(/[.!?]+$/g, "");
  if (!text) return false;
  if (text.split(/\s+/).length > 12) return false;
  return /^(continua|continuate|riprendi|riprendiamo|prosegui|procedi|vai avanti|fallo|fai pure|ok|okay|si|sì|yes|go on|continue|resume|keep going|do it)(\b|$)/i.test(text);
}

export function routeVibeMode(
  requested: VibeModeSelection,
  _userText: string,
  _previous?: VibeModeId,
): VibeModeRoute {
  const parsed = parseVibeMode(requested) ?? "classic";
  if (parsed !== "classic" && parsed !== "auto") {
    return { requested, resolved: parsed, confidence: 1, reasons: [`modalita' selezionata: ${requested}`] };
  }
  return {
    requested,
    resolved: "classic",
    confidence: 1,
    reasons: ["profilo classic"],
  };
}

export function renderVibeModeBlock(route: VibeModeRoute, env: NodeJS.ProcessEnv = process.env): string {
  const spec = vibeModeSpec(route.resolved, env);
  const rules = spec.operatingRules.map((rule, index) => `@regola[${index + 1}]: "${escapeValue(rule)}"`);
  const gates = spec.completionGates.map((gate, index) => `@gate[${index + 1}]: "${escapeValue(gate)}"`);
  return `[VIBE_MODE]
INDICE
1 = profilo
2 = processo
3 = gate

DEFINIZIONI
@profilo[attivo]: id=${spec.id}, nome="${escapeValue(spec.label)}", confidence=${route.confidence.toFixed(2)}
@profilo[scopo]: "${escapeValue(spec.summary)}"
@azione[prima]: "${escapeValue(spec.firstMove)}"
${rules.join("\n")}
${gates.join("\n")}

OUTPUT: applica davvero processo e gate del profilo; non limitarti a citarne il nome.`;
}

export function turnVibeModeBlock(route: VibeModeRoute, env: NodeJS.ProcessEnv = process.env): string {
  return route.resolved === "classic" ? "" : renderVibeModeBlock(route, env);
}

function escapeValue(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/"/g, "'");
}
