import { contextWindowFor, type CompactionConfig } from "../core/compaction.js";
import { autoCompactThreshold, contextPolicy, parseTokenCount, workingContextLimits } from "../core/context-policy.js";
import { maxInputFor, resolveMaxTokens } from "../core/model-limits.js";

export type WindowArg =
  | { readonly kind: "show" }
  | { readonly kind: "set"; readonly tokens: number }
  | { readonly kind: "invalid" };

export type AutoCompactArg =
  | { readonly kind: "show" }
  | { readonly kind: "tokens"; readonly tokens: number }
  | { readonly kind: "enabled"; readonly enabled: boolean }
  | { readonly kind: "invalid" };

export const MAX_CONTEXT_WINDOW = 10_000_000;

const AUTO = /^(auto|default|0|reset)$/i;

export function parseWindowArg(raw: string): WindowArg {
  const value = raw.trim();
  if (!value) return { kind: "show" };
  if (AUTO.test(value)) return { kind: "set", tokens: 0 };
  const tokens = parseTokenCount(value);
  if (tokens === undefined || tokens < 1_000 || tokens > MAX_CONTEXT_WINDOW) return { kind: "invalid" };
  return { kind: "set", tokens };
}

export function parseAutoCompactArg(raw: string): AutoCompactArg {
  const value = raw.trim();
  if (!value) return { kind: "show" };
  if (AUTO.test(value)) return { kind: "tokens", tokens: 0 };
  if (/^(off|no|false|disattiva)$/i.test(value)) return { kind: "enabled", enabled: false };
  if (/^(on|si|yes|true|attiva)$/i.test(value)) return { kind: "enabled", enabled: true };
  const tokens = parseTokenCount(value);
  if (tokens === undefined || tokens < 1_000) return { kind: "invalid" };
  return { kind: "tokens", tokens };
}

export function shortTokens(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v >= 1_000_000) return `${oneDecimal(v / 1_000_000)}M`;
  if (v >= 1_000) return `${oneDecimal(v / 1_000)}k`;
  return String(v);
}

function oneDecimal(n: number): string {
  return String(Math.round(n * 10) / 10);
}

export interface ContextSettingsSummary {
  readonly window: number;
  readonly windowOverride: boolean;
  readonly usable: number;
  readonly enabled: boolean;
  readonly requested: number;
  readonly autoCompactAt: number | null;
  readonly checkpointAt: number | null;
  readonly clamped: boolean;
}

export function contextSettingsSummary(config: {
  readonly model: string;
  readonly maxTokens: number;
  readonly contextWindow: number;
  readonly compaction: CompactionConfig;
}, env: NodeJS.ProcessEnv): ContextSettingsSummary {
  const policy = contextPolicy(env);
  const window = contextWindowFor(config.model, config.contextWindow);
  const requested = config.compaction.autoCompactTokens;
  const limits = workingContextLimits(policy, window, config.compaction.reserveTokens,
    resolveMaxTokens(config.maxTokens, config.model), maxInputFor(config.model), requested);
  const enabled = config.compaction.enabled;
  return {
    window,
    windowOverride: config.contextWindow > 0,
    usable: limits.active,
    enabled,
    requested,
    autoCompactAt: enabled ? Math.round(autoCompactThreshold(policy, limits)) : null,
    checkpointAt: enabled ? Math.round(limits.checkpoint) : null,
    clamped: requested > 0 && requested > limits.active,
  };
}
