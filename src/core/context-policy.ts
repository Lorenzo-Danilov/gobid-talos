export type ContextPlacement = "system" | "turn";

export type ContextLearningMode = "online" | "deferred" | "off";

export type RoomCompactionMode = "always" | "threshold" | "never";

export interface ContextPolicy {
  readonly chat: boolean;
  readonly placement: ContextPlacement;
  readonly learning: ContextLearningMode;
  readonly roomCompaction: RoomCompactionMode;
  readonly compactAtFraction: number;
  readonly autoCompactFraction: number;
  readonly workingContextTokens: number;
  readonly largeWindowCap?: boolean;
}

export const AUTOCOMPACT_FRACTION = 0.92;

const CHAT_DEFAULTS: ContextPolicy = {
  chat: true,
  placement: "turn",
  learning: "deferred",
  roomCompaction: "threshold",
  compactAtFraction: 0.9,
  autoCompactFraction: AUTOCOMPACT_FRACTION,
  workingContextTokens: 0,
};

const AGENT_DEFAULTS: ContextPolicy = {
  chat: false,
  placement: "turn",
  learning: "deferred",
  roomCompaction: "threshold",
  compactAtFraction: 0.9,
  autoCompactFraction: AUTOCOMPACT_FRACTION,
  workingContextTokens: 0,
};

export function isChatHostProfile(env: NodeJS.ProcessEnv): boolean {
  const raw = (env["TALOS_HOST_PROFILE"] ?? "").trim().toLowerCase();
  return raw === "chat";
}

export function contextPolicy(env: NodeJS.ProcessEnv): ContextPolicy {
  const base = isChatHostProfile(env) ? CHAT_DEFAULTS : AGENT_DEFAULTS;
  return {
    chat: base.chat,
    placement: parsePlacement(env["TALOS_CTX_PLACEMENT"]) ?? base.placement,
    learning: parseLearning(env["TALOS_CTX_LEARN"]) ?? base.learning,
    roomCompaction: parseRoomCompaction(env["TALOS_ROOM_COMPACT"]) ?? base.roomCompaction,
    compactAtFraction: parseFraction(env["TALOS_COMPACT_AT"]) ?? base.compactAtFraction,
    autoCompactFraction: parsePercent(env["TALOS_AUTOCOMPACT_PCT_OVERRIDE"]) ?? base.autoCompactFraction,
    workingContextTokens: positiveInteger(env["TALOS_WORKING_CONTEXT_TOKENS"]) ?? base.workingContextTokens,
    largeWindowCap: parsePercent(env["TALOS_AUTOCOMPACT_PCT_OVERRIDE"]) === undefined
      && !/^(0|off|false|no)$/i.test(env["TALOS_LARGE_WINDOW_AUTOCOMPACT"] ?? ""),
  };
}

export interface WorkingContextLimits {
  readonly active: number;
  readonly checkpoint: number;
  readonly target?: number;
}

export const LARGE_WINDOW = 1_000_000;
export const LARGE_WINDOW_AUTOCOMPACT_TOKENS = 400_000;

export function workingContextLimits(policy: ContextPolicy, window: number, reserve: number, outputTokens = 0, inputLimit = window,
  targetTokens = 0): WorkingContextLimits {
  if (!(targetTokens > 0) && window >= LARGE_WINDOW && policy.largeWindowCap) {
    targetTokens = LARGE_WINDOW_AUTOCOMPACT_TOKENS;
  }
  const outputReserve = Math.min(outputTokens, Math.floor(window / 4));
  const active = Math.max(1, Math.min(policy.workingContextTokens || window, inputLimit, window - Math.max(reserve, outputReserve)));
  if (Number.isFinite(targetTokens) && targetTokens > 0) {
    const target = Math.min(Math.floor(targetTokens), active);
    return { active, checkpoint: target, target };
  }
  return { active, checkpoint: active * policy.compactAtFraction };
}

export function autoCompactThreshold(policy: ContextPolicy, limits: { readonly active: number; readonly target?: number }): number {
  if (limits.target && limits.target > 0) return Math.min(limits.target, limits.active);
  return limits.active * policy.autoCompactFraction;
}

export function parseTokenCount(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : undefined;
  if (typeof raw !== "string") return undefined;
  const match = /^(\d+(?:\.\d+)?)\s*([km])?$/i.exec(raw.trim().replace(/[_\s,']/g, ""));
  if (!match) return undefined;
  const unit = (match[2] ?? "").toLowerCase();
  const n = Math.floor(Number(match[1]) * (unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1));
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

function positiveInteger(raw: string | undefined): number | undefined {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

function parsePlacement(raw: string | undefined): ContextPlacement | undefined {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "system" || value === "prompt") return "system";
  if (value === "turn" || value === "message" || value === "tail") return "turn";
  return undefined;
}

function parseLearning(raw: string | undefined): ContextLearningMode | undefined {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return undefined;
  if (value === "0" || value === "off" || value === "false" || value === "no") return "off";
  if (value === "1" || value === "on" || value === "true" || value === "yes" || value === "online") return "online";
  if (value === "deferred" || value === "defer" || value === "async" || value === "background") return "deferred";
  return undefined;
}

function parseRoomCompaction(raw: string | undefined): RoomCompactionMode | undefined {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "always" || value === "1" || value === "on" || value === "true") return "always";
  if (value === "threshold" || value === "auto" || value === "soglia") return "threshold";
  if (value === "never" || value === "0" || value === "off" || value === "false") return "never";
  return undefined;
}

function parsePercent(raw: string | undefined): number | undefined {
  const value = (raw ?? "").trim().replace(/%$/, "");
  if (!value) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 100) return undefined;
  return n / 100;
}

function parseFraction(raw: string | undefined): number | undefined {
  const n = Number((raw ?? "").trim());
  if (!Number.isFinite(n) || n <= 0 || n >= 1) return undefined;
  return n;
}
