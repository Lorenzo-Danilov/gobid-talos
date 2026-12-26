import type { Message, ToolResultPart } from "./types.js";
import { estimateTokens } from "./token-estimate.js";
import { readPass } from "./read-pass.js";

export interface ToolIndexPolicy {
  readonly enabled: boolean;
  readonly triggerTokens: number;
  readonly keepTokens: number;
  readonly keepRecent: number;
  readonly minTokens: number;
}

export const DEFAULT_TOOL_INDEX: ToolIndexPolicy = {
  enabled: true,
  triggerTokens: 24_000,
  keepTokens: 8_000,
  keepRecent: 4,
  minTokens: 150,
};

const TRIGGER_SHARE = 0.12;
const KEEP_SHARE = 0.06;

export function toolIndexPolicy(env: NodeJS.ProcessEnv, contextWindow = 0): ToolIndexPolicy {
  const flag = (env["TALOS_TOOL_INDEX"] ?? "").trim().toLowerCase();
  const enabled = !(flag === "0" || flag === "off" || flag === "false" || flag === "no");
  const positive = (raw: string | undefined, fallback: number): number => {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
  };
  const window = Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : 0;
  const scaledTrigger = window ? Math.max(DEFAULT_TOOL_INDEX.triggerTokens, Math.round(window * TRIGGER_SHARE)) : DEFAULT_TOOL_INDEX.triggerTokens;
  const scaledKeep = window ? Math.max(DEFAULT_TOOL_INDEX.keepTokens, Math.round(window * KEEP_SHARE)) : DEFAULT_TOOL_INDEX.keepTokens;
  const trigger = positive(env["TALOS_TOOL_INDEX_TRIGGER"], scaledTrigger);
  const keep = positive(env["TALOS_TOOL_INDEX_KEEP"], scaledKeep);
  return {
    enabled,
    triggerTokens: trigger,
    keepTokens: Math.min(keep, Math.max(1, trigger - 1)),
    keepRecent: positive(env["TALOS_TOOL_INDEX_KEEP_RECENT"], DEFAULT_TOOL_INDEX.keepRecent),
    minTokens: positive(env["TALOS_TOOL_INDEX_MIN"], DEFAULT_TOOL_INDEX.minTokens),
  };
}

export interface DemotedRef {
  readonly callId: string;
  readonly storedId: string;
  readonly name: string;
  readonly tokens: number;
  readonly images: number;
}

export interface ToolIndexPlan {
  readonly refs: readonly DemotedRef[];
  readonly freedTokens: number;
  readonly verbatimTokens: number;
}

export const EMPTY_PLAN: ToolIndexPlan = { refs: [], freedTokens: 0, verbatimTokens: 0 };

export interface ToolIndexInput {
  readonly messages: readonly Message[];
  readonly policy: ToolIndexPolicy;
  readonly archivedId: (callId: string) => string | null;
}

export function planToolResultDemotion(input: ToolIndexInput): ToolIndexPlan {
  return readPass(() => demotionPlan(input));
}

function demotionPlan(input: ToolIndexInput): ToolIndexPlan {
  const { policy } = input;
  if (!policy.enabled) return EMPTY_PLAN;

  const names = toolNamesById(input.messages);
  const candidates: DemotedRef[] = [];
  let verbatimTokens = 0;
  let remaining = 0;
  let demotable = 0;
  let nextCandidate = 0;
  const refs: DemotedRef[] = [];
  const results: { part: ToolResultPart; tokens: number }[] = [];
  for (const message of input.messages) {
    for (const part of message.content) {
      if (part.type !== "tool_result") continue;
      if (isDemoted(part.output)) continue;
      results.push({ part, tokens: estimateTokens(part.output) });
    }
  }
  for (let index = 0; index < results.length; index++) {
    const current = results[index]!;
    verbatimTokens += current.tokens;
    remaining += current.tokens;
    const eligible = results[index - Math.max(0, policy.keepRecent)];
    if (eligible && !eligible.part.isError && eligible.tokens >= policy.minTokens) {
      const { part, tokens } = eligible;
      const storedId = input.archivedId(part.callId);
      if (storedId) {
        candidates.push({ callId: part.callId, storedId,
          name: names.get(part.callId) ?? "strumento", tokens, images: part.media?.length ?? 0 });
        demotable += tokens;
      }
    }
    if (demotable < policy.triggerTokens) continue;
    while (nextCandidate < candidates.length && remaining > policy.keepTokens) {
      const ref = candidates[nextCandidate++]!;
      refs.push(ref);
      remaining -= ref.tokens;
      demotable -= ref.tokens;
    }
  }
  return {
    refs,
    freedTokens: refs.reduce((sum, ref) => sum + ref.tokens, 0),
    verbatimTokens,
  };
}

export function applyToolResultDemotion(
  messages: readonly Message[],
  plan: ToolIndexPlan,
): readonly Message[] {
  if (!plan.refs.length) return messages;
  const byCallId = new Map(plan.refs.map((ref) => [ref.callId, ref]));
  return messages.map((message) => {
    if (!message.content.some((part) => part.type === "tool_result" && byCallId.has(part.callId))) {
      return message;
    }
    return {
      ...message,
      content: message.content.map((part) => {
        if (part.type !== "tool_result") return part;
        const ref = byCallId.get(part.callId);
        if (!ref) return part;
        const { media: _media, ...rest } = part;
        return { ...rest, output: demotedText(ref, part.output) };
      }),
    };
  });
}

const MARKER = "[risultato archiviato";

export function isDemoted(output: string): boolean {
  return output.startsWith(MARKER);
}

export function demotedText(ref: DemotedRef, output: string): string {
  const head = headLines(output, 2, 200);
  const parts = [
    `${MARKER} · ${ref.name} · ${output.length} caratteri (~${ref.tokens} token)`,
    ...(head ? [`inizio: ${head}`] : []),
    ...(ref.images ? [`${ref.images === 1 ? "1 immagine" : `${ref.images} immagini`} non piu' allegate: riacquisisci se servono`] : []),
    `integrale: output_page id="${ref.storedId}" page=1`,
  ];
  return `${parts.join("\n")}]`;
}

function headLines(text: string, lines: number, max: number): string {
  const head = String(text || "")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(0, lines)
    .join(" / ")
    .replace(/\s+/g, " ")
    .trim();
  if (!head) return "";
  return head.length > max ? `${head.slice(0, max - 1)}…` : head;
}


const META_BLOB_CHARS = 4_096;

export function slimToolResultForSession(part: ToolResultPart): ToolResultPart {
  const content = part.content?.filter((block) => block.type !== "image");
  const meta = part._meta ? stripBlobs(part._meta) : undefined;
  const droppedContent = (part.content?.length ?? 0) !== (content?.length ?? 0);
  if (!droppedContent && meta === part._meta) return part;
  const next: Record<string, unknown> = { ...part };
  if (content && content.length) next["content"] = content;
  else delete next["content"];
  if (meta && Object.keys(meta).length) next["_meta"] = meta;
  else delete next["_meta"];
  return next as unknown as ToolResultPart;
}

export function slimMessageForSession(message: Message): Message {
  if (!message.content.some((part) => part.type === "tool_result")) return message;
  const content = message.content.map((part) => (part.type === "tool_result" ? slimToolResultForSession(part) : part));
  return content.every((part, index) => part === message.content[index]) ? message : { ...message, content };
}

function stripBlobs(value: Record<string, unknown>): Record<string, unknown> {
  let changed = false;
  const walk = (input: unknown): unknown => {
    if (typeof input === "string") {
      if (input.length <= META_BLOB_CHARS) return input;
      changed = true;
      return `[blob rimosso dalla cronologia: ${input.length} caratteri]`;
    }
    if (Array.isArray(input)) return input.map(walk);
    if (input && typeof input === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(input as Record<string, unknown>)) out[key] = walk(item);
      return out;
    }
    return input;
  };
  const result = walk(value) as Record<string, unknown>;
  return changed ? result : value;
}


export interface MediaBudgetPolicy {
  readonly enabled: boolean;
  readonly keepImages: number;
  readonly triggerImages?: number;
}

const MEDIA_TRIGGER_MARGIN = 4;

export const DEFAULT_MEDIA_BUDGET: MediaBudgetPolicy = { enabled: true, keepImages: 2, triggerImages: 2 + MEDIA_TRIGGER_MARGIN };

export function mediaBudgetPolicy(env: NodeJS.ProcessEnv): MediaBudgetPolicy {
  const flag = (env["TALOS_MEDIA_BUDGET"] ?? "").trim().toLowerCase();
  const raw = Number(env["TALOS_MEDIA_KEEP"]);
  const keepImages = Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : DEFAULT_MEDIA_BUDGET.keepImages;
  const trigger = Number(env["TALOS_MEDIA_TRIGGER"]);
  return {
    enabled: !(flag === "0" || flag === "off" || flag === "false" || flag === "no"),
    keepImages,
    triggerImages: Number.isFinite(trigger) && trigger >= keepImages ? Math.trunc(trigger) : keepImages + MEDIA_TRIGGER_MARGIN,
  };
}

export interface MediaEvictionPlan {
  readonly callIds: readonly string[];
  readonly images: number;
  readonly bytes: number;
  readonly totalImages: number;
}

export const EMPTY_MEDIA_PLAN: MediaEvictionPlan = { callIds: [], images: 0, bytes: 0, totalImages: 0 };

export function planMediaEviction(input: {
  readonly messages: readonly Message[];
  readonly policy: MediaBudgetPolicy;
}): MediaEvictionPlan {
  if (!input.policy.enabled) return EMPTY_MEDIA_PLAN;
  const carriers: { callId: string; images: number; bytes: number }[] = [];
  for (const message of input.messages) {
    for (const part of message.content) {
      if (part.type !== "tool_result" || !part.media?.length) continue;
      carriers.push({
        callId: part.callId,
        images: part.media.length,
        bytes: part.media.reduce((sum, image) => sum + image.data.length, 0),
      });
    }
  }
  const totalImages = carriers.reduce((sum, item) => sum + item.images, 0);
  const keepImages = input.policy.keepImages;
  const trigger = Math.max(keepImages, input.policy.triggerImages ?? keepImages + MEDIA_TRIGGER_MARGIN);
  if (totalImages <= trigger) return { ...EMPTY_MEDIA_PLAN, totalImages };

  const evicted = new Set<string>();
  let live = 0;
  let oldest = 0;
  for (const carrier of carriers) {
    live += carrier.images;
    if (live <= trigger) continue;
    while (oldest < carriers.length && live > keepImages) {
      const candidate = carriers[oldest]!;
      if (candidate === carrier) break;
      evicted.add(candidate.callId);
      live -= candidate.images;
      oldest += 1;
    }
  }
  const dropped = carriers.filter((carrier) => evicted.has(carrier.callId));
  return {
    callIds: dropped.map((carrier) => carrier.callId),
    images: dropped.reduce((sum, carrier) => sum + carrier.images, 0),
    bytes: dropped.reduce((sum, carrier) => sum + carrier.bytes, 0),
    totalImages,
  };
}

const MEDIA_NOTE = "[schermata non piu' allegata";

export function applyMediaEviction(
  messages: readonly Message[],
  plan: MediaEvictionPlan,
): readonly Message[] {
  if (!plan.callIds.length) return messages;
  const drop = new Set(plan.callIds);
  return messages.map((message) => {
    if (!message.content.some((part) => part.type === "tool_result" && drop.has(part.callId) && part.media?.length)) {
      return message;
    }
    return {
      ...message,
      content: message.content.map((part) => {
        if (part.type !== "tool_result" || !drop.has(part.callId) || !part.media?.length) return part;
        const kb = Math.round(part.media.reduce((sum, image) => sum + image.data.length, 0) / 1024);
        const count = part.media.length;
        const { media: _media, ...rest } = part;
        const note = `${MEDIA_NOTE}: ${count === 1 ? "1 immagine" : `${count} immagini`}, ${kb} KB `
          + "rimossi dalla finestra perche' mostravano uno stato superato. Riacquisisci se serve rivedere.]";
        return { ...rest, output: `${part.output}\n${note}` };
      }),
    };
  });
}

function toolNamesById(messages: readonly Message[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const message of messages) {
    for (const part of message.content) {
      if (part.type === "tool_call") names.set(part.id, part.name);
    }
  }
  return names;
}
