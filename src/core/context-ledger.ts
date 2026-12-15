import { contextWindowFor, estimateToolDefinitionTokens, IMAGE_TOKEN_ESTIMATE } from "./compaction.js";
import type { Message, ToolDef } from "./types.js";
import { maxInputFor } from "./model-limits.js";
import { estimateTokens } from "./token-estimate.js";

export interface ContextBlockInput {
  readonly key: string;
  readonly label: string;
  readonly text?: string;
  readonly tokens?: number;
  readonly cacheable?: boolean;
  readonly detail?: string;
}

export interface ContextSlice {
  readonly key: string;
  readonly label: string;
  readonly tokens: number;
  readonly share: number;
  readonly cacheable: boolean;
  readonly detail?: string;
}

export interface ContextHeavyItem {
  readonly kind: "tool_result" | "tool_call" | "text" | "image";
  readonly label: string;
  readonly tokens: number;
  readonly role: string;
}

export interface ContextHistoryStats {
  readonly messages: number;
  readonly textTokens: number;
  readonly toolCallTokens: number;
  readonly toolResultTokens: number;
  readonly toolResults: number;
  readonly images: number;
  readonly imageTokens: number;
}

export interface ContextPackStats {
  readonly tokens: number;
  readonly selected: number;
  readonly dropped: number;
  readonly utility?: number;
  readonly staleRate?: number;
}

export interface ContextLedger {
  readonly admission?: { readonly estimatedInputTokens: number; readonly calibration: number; readonly outputTokens: number; readonly fits: boolean };
  readonly at: number;
  readonly model: string;
  readonly turn: number;
  readonly window: number;
  readonly reserve: number;
  readonly compactAt: number;
  readonly autoCompactAt: number | null;
  readonly tokens: number;
  readonly fraction: number;
  readonly pressure: number;
  readonly cacheable: number;
  readonly volatile: number;
  readonly slices: readonly ContextSlice[];
  readonly history: ContextHistoryStats;
  readonly tools: { readonly total: number; readonly tokens: number };
  readonly compaction: {
    readonly at: number;
    readonly tokensBefore: number;
    readonly summaryTokens: number;
  } | null;
  readonly heaviest: readonly ContextHeavyItem[];
  readonly pack: ContextPackStats | null;
  readonly demoted: { readonly count: number; readonly freedTokens: number } | null;
}

export interface ContextLedgerInput {
  readonly model: string;
  readonly turn?: number;
  readonly contextWindow?: number;
  readonly reserveTokens?: number;
  readonly workingContextTokens?: number;
  readonly autoCompactAt?: number | null;
  readonly system: string;
  readonly systemBlocks?: readonly ContextBlockInput[];
  readonly turnBlocks?: readonly ContextBlockInput[];
  readonly tools?: readonly ToolDef[];
  readonly messages?: readonly Message[];
  readonly compaction?: {
    readonly ts: number;
    readonly tokensBefore: number;
    readonly summary: string;
  } | null;
  readonly pack?: ContextPackStats | null;
  readonly demoted?: { readonly count: number; readonly freedTokens: number } | null;
  readonly now?: number;
}

const HEAVY_MIN_TOKENS = 400;
const HEAVY_LIMIT = 6;

export function buildContextLedger(input: ContextLedgerInput): ContextLedger {
  const now = input.now ?? Date.now();
  const window = contextWindowFor(input.model, input.contextWindow ?? 0);
  const reserve = Math.max(0, input.reserveTokens ?? 0);
  const compactAt = Math.max(1, Math.min(window - reserve, maxInputFor(input.model), input.workingContextTokens || window));

  const slices: ContextSlice[] = [];
  const push = (block: ContextBlockInput, cacheable: boolean): number => {
    const tokens = block.tokens ?? (block.text ? estimateTokens(block.text) : 0);
    if (tokens <= 0) return 0;
    slices.push({
      key: block.key,
      label: block.label,
      tokens,
      share: 0,
      cacheable: block.cacheable ?? cacheable,
      ...(block.detail ? { detail: block.detail } : {}),
    });
    return tokens;
  };

  const systemTotal = estimateTokens(input.system || "");
  let declared = 0;
  for (const block of input.systemBlocks ?? []) declared += push(block, true);
  const residual = systemTotal - declared;
  if (residual > 8) {
    slices.push({
      key: "system-other",
      label: "Altro nel prompt di sistema",
      tokens: residual,
      share: 0,
      cacheable: true,
    });
  }

  const toolDefs = input.tools ?? [];
  const toolTokens = estimateToolDefinitionTokens(toolDefs);
  if (toolTokens > 0) {
    slices.push({
      key: "tools",
      label: "Schemi degli strumenti",
      tokens: toolTokens,
      share: 0,
      cacheable: true,
      detail: `${toolDefs.length} ${toolDefs.length === 1 ? "strumento" : "strumenti"} nel percorso diretto`,
    });
  }

  const history = walkHistory(input.messages ?? []);
  if (history.textTokens > 0) {
    slices.push({
      key: "history-text",
      label: "Conversazione",
      tokens: history.textTokens,
      share: 0,
      cacheable: true,
      detail: `${history.messages} ${history.messages === 1 ? "messaggio" : "messaggi"} in finestra`,
    });
  }
  if (history.toolCallTokens > 0) {
    slices.push({
      key: "history-tool-calls",
      label: "Chiamate agli strumenti",
      tokens: history.toolCallTokens,
      share: 0,
      cacheable: true,
    });
  }
  if (history.toolResultTokens > 0) {
    slices.push({
      key: "history-tool-results",
      label: "Risultati degli strumenti",
      tokens: history.toolResultTokens,
      share: 0,
      cacheable: true,
      detail: `${history.toolResults} ${history.toolResults === 1 ? "risultato" : "risultati"} in finestra`,
    });
  }
  if (history.imageTokens > 0) {
    slices.push({
      key: "history-images",
      label: "Immagini",
      tokens: history.imageTokens,
      share: 0,
      cacheable: true,
      detail: `${history.images} ${history.images === 1 ? "immagine" : "immagini"} · stima ${IMAGE_TOKEN_ESTIMATE} token ciascuna`,
    });
  }

  for (const block of input.turnBlocks ?? []) push(block, false);

  const tokens = slices.reduce((sum, slice) => sum + slice.tokens, 0);
  const withShare = slices
    .map((slice) => ({ ...slice, share: tokens > 0 ? slice.tokens / tokens : 0 }))
    .sort((a, b) => b.tokens - a.tokens);
  const cacheable = withShare.reduce((sum, slice) => sum + (slice.cacheable ? slice.tokens : 0), 0);

  return {
    at: now,
    model: String(input.model || ""),
    turn: Math.max(0, Math.trunc(input.turn ?? 0)),
    window,
    reserve,
    compactAt,
    autoCompactAt: input.autoCompactAt && input.autoCompactAt > 0 ? Math.round(input.autoCompactAt) : null,
    tokens,
    fraction: Math.min(1, tokens / Math.max(1, window)),
    pressure: Math.min(1, tokens / compactAt),
    cacheable,
    volatile: Math.max(0, tokens - cacheable),
    slices: withShare,
    history,
    tools: { total: toolDefs.length, tokens: toolTokens },
    compaction: input.compaction
      ? {
          at: input.compaction.ts,
          tokensBefore: input.compaction.tokensBefore,
          summaryTokens: estimateTokens(input.compaction.summary || ""),
        }
      : null,
    heaviest: history.heaviest,
    pack: input.pack ?? null,
    demoted: input.demoted && input.demoted.count > 0 ? input.demoted : null,
  };
}

interface HistoryWalk extends ContextHistoryStats {
  readonly heaviest: readonly ContextHeavyItem[];
}

function walkHistory(messages: readonly Message[]): HistoryWalk {
  const names = new Map<string, string>();
  const heavy: ContextHeavyItem[] = [];
  let textTokens = 0;
  let toolCallTokens = 0;
  let toolResultTokens = 0;
  let toolResults = 0;
  let images = 0;

  for (const message of messages) {
    for (const part of message.content) {
      if (part.type === "tool_call") names.set(part.id, part.name);
    }
  }

  for (const message of messages) {
    const role = String(message.role || "");
    for (const part of message.content) {
      if (part.type === "text") {
        const tokens = estimateTokens(part.text);
        textTokens += tokens;
        if (tokens >= HEAVY_MIN_TOKENS) {
          heavy.push({ kind: "text", label: firstWords(part.text), tokens, role });
        }
        continue;
      }
      if (part.type === "tool_call") {
        const tokens = estimateTokens(part.name + JSON.stringify(part.input));
        toolCallTokens += tokens;
        if (tokens >= HEAVY_MIN_TOKENS) {
          heavy.push({ kind: "tool_call", label: `${part.name} (argomenti)`, tokens, role });
        }
        continue;
      }
      if (part.type === "tool_result") {
        const tokens = estimateTokens(part.output);
        toolResultTokens += tokens;
        toolResults += 1;
        const media = part.media?.length ?? 0;
        images += media;
        if (tokens >= HEAVY_MIN_TOKENS) {
          heavy.push({ kind: "tool_result", label: names.get(part.callId) ?? "strumento", tokens, role });
        }
        continue;
      }
      if (part.type === "image") images += 1;
    }
  }

  const imageTokens = images * IMAGE_TOKEN_ESTIMATE;
  if (images > 0) {
    heavy.push({
      kind: "image",
      label: `${images} ${images === 1 ? "immagine" : "immagini"} nel contesto`,
      tokens: imageTokens,
      role: "user",
    });
  }

  return {
    messages: messages.length,
    textTokens,
    toolCallTokens,
    toolResultTokens,
    toolResults,
    images,
    imageTokens,
    heaviest: heavy.sort((a, b) => b.tokens - a.tokens).slice(0, HEAVY_LIMIT),
  };
}

function firstWords(text: string): string {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > 60 ? `${clean.slice(0, 59)}…` : clean || "testo";
}
