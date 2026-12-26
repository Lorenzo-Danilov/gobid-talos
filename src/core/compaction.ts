import { modelCapabilities } from "../providers/models-dev.js";
import { documentTokens } from "./tool-documents.js";
import { limitSetting } from "../providers/model-settings.js";
import type { Message, Provider, ToolDef } from "./types.js";
import { estimateTokens } from "./token-estimate.js";
import { flattenMessage } from "./message-text.js";
import { compatReasoningText } from "../providers/compat-reasoning.js";


export interface CompactionConfig {
  readonly enabled: boolean;
  readonly reserveTokens: number;
  readonly keepRecentTokens: number;
  readonly perRoom: boolean;
  readonly roomFanout: number;
  readonly autoCompactTokens: number;
}

export const DEFAULT_COMPACTION: CompactionConfig = {
  enabled: true,
  reserveTokens: 16_384,
  keepRecentTokens: 20_000,
  perRoom: true,
  roomFanout: 8,
  autoCompactTokens: 0,
};

export const IMAGE_TOKEN_ESTIMATE = 1_400;

function messageImages(message: Message): number {
  return message.content.reduce((count, part) => {
    if (part.type === "image") return count + 1;
    if (part.type === "tool_result") return count + (part.media?.length ?? 0);
    return count;
  }, 0);
}

interface MessageTokens {
  readonly content: Message["content"];
  readonly parts: number;
  readonly tokens: number;
}

const messageTokens = new WeakMap<Message, MessageTokens>();
function estimateMessageTokens(message: Message): number {
  const cached = messageTokens.get(message);
  if (cached && cached.content === message.content && cached.parts === message.content.length) return cached.tokens;
  const tokens = estimateTokens(flattenMessage(message, "")) + estimateTokens(compatReasoningText(message)) + messageImages(message) * IMAGE_TOKEN_ESTIMATE
    + message.content.reduce((sum, part) => part.type === "tool_result" ? sum + documentTokens(part) : sum, 0) + 4;
  messageTokens.set(message, { content: message.content, parts: message.content.length, tokens });
  return tokens;
}

const messagesTokens = new WeakMap<readonly Message[], number>();
export function estimateMessagesTokens(messages: readonly Message[]): number {
  const cached = messagesTokens.get(messages);
  if (cached !== undefined) return cached;
  const tokens = messages.reduce((acc, m) => acc + estimateMessageTokens(m), 0);
  if (Object.isFrozen(messages)) messagesTokens.set(messages, tokens);
  return tokens;
}

const toolDefinitionTokens = new WeakMap<readonly ToolDef[], number>();
export function estimateToolDefinitionTokens(tools: readonly ToolDef[]): number {
  const cached = toolDefinitionTokens.get(tools);
  if (cached !== undefined) return cached;
  const tokens = tools.length ? estimateTokens(JSON.stringify(tools.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema ?? tool.schema ?? {} },
  })))) : 0;
  if (Object.isFrozen(tools)) toolDefinitionTokens.set(tools, tokens);
  return tokens;
}

export function contextWindowFor(model: string, override = 0): number {
  if (override > 0) return override;
  const catalogLimit = limitSetting(model, "context") ?? modelCapabilities(model)?.context;
  if (catalogLimit && catalogLimit > 0) return catalogLimit;
  const m = model.toLowerCase();
  if (m.includes("1m")) return 1_000_000;
  if (m.includes("gpt-5.6") || m.includes("gpt-6")) return 1_050_000;
  if (/claude-(?:fable|opus|sonnet)-5(?:\b|[-.])/.test(m)) return 1_000_000;
  if (m.includes("gpt-5") || m.includes("codex")) return 272_000;
  if (/opus-4|sonnet-4/.test(m)) return 1_000_000;
  if (m.includes("claude")) return 200_000;
  if (m.includes("gemini")) return 1_000_000;
  if (m.includes("llama") || m.includes("mistral") || m.includes("deepseek")) return 128_000;
  return 128_000;
}

export function shouldCompact(
  contextTokens: number,
  contextWindow: number,
  reserveTokens: number,
): boolean {
  return contextTokens > contextWindow - reserveTokens;
}

export type CompactionMove = "none" | "speculative" | "await" | "now";

export const SPECULATIVE_FRACTION = 0.8;

export function planCompactionMove(input: {
  readonly enabled: boolean;
  readonly tokens: number;
  readonly contextWindow: number;
  readonly reserveTokens: number;
  readonly inFlight: boolean;
  readonly speculativeFraction?: number;
}): CompactionMove {
  if (!input.enabled) return "none";
  if (shouldCompact(input.tokens, input.contextWindow, input.reserveTokens)) {
    return input.inFlight ? "await" : "now";
  }
  if (input.inFlight) return "none";
  const fraction = input.speculativeFraction ?? SPECULATIVE_FRACTION;
  const threshold = Math.max(0, input.contextWindow - input.reserveTokens);
  return input.tokens > threshold * fraction ? "speculative" : "none";
}

export interface CompactionPlan {
  readonly cutIndex: number;
  readonly toSummarize: readonly Message[];
  readonly toKeep: readonly Message[];
}

export function planCompaction(
  messages: readonly Message[],
  keepRecentTokens: number,
): CompactionPlan | null {
  if (messages.length < 2) return null;
  let acc = 0;
  let cut = messages.length;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg) continue;
    acc += estimateMessagesTokens([msg]);
    cut = i;
    if (acc >= keepRecentTokens) break;
  }
  let boundary = cut;
  while (boundary > 0) {
    const message = messages[boundary];
    if (message?.role === "user" && !message.content.some((part) => part.type === "tool_result")) break;
    boundary -= 1;
  }
  if (boundary <= 0 || estimateMessagesTokens(messages.slice(boundary)) > Math.max(keepRecentTokens * 2, keepRecentTokens + 4_000)) {
    if (cut <= 0) return null;
    boundary = cut;
  }
  const resultPositions = new Map<string, number>();
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    for (const part of messages[i]!.content) {
      if (part.type === "tool_result" && !resultPositions.has(part.callId)) resultPositions.set(part.callId, i);
      if (part.type === "tool_call" && i < boundary && (resultPositions.get(part.id) ?? -1) >= boundary) {
        boundary = i;
      }
    }
  }
  if (boundary <= 0 || boundary >= messages.length) return null;
  return {
    cutIndex: boundary,
    toSummarize: messages.slice(0, boundary),
    toKeep: messages.slice(boundary),
  };
}


const EXCERPT_MAX_CHARS = 1_400;
const EXCERPT_LINE_MAX = 220;

export function verifySummary(
  summary: string,
  anchors: readonly string[],
  preservedMessages: readonly Message[] = [],
): readonly string[] {
  const hay = [summary, ...preservedMessages.map((m) => flattenMessage(m, ""))].join("\n").toLowerCase();
  return anchors
    .map((a) => a.trim())
    .filter((a) => a.length > 1 && !hay.includes(a.toLowerCase()));
}

export function protectedExcerpts(
  messages: readonly Message[],
  anchors: readonly string[],
  maxChars = EXCERPT_MAX_CHARS,
): readonly string[] {
  if (!anchors.length) return [];
  const lines = messages.flatMap((m) => flattenMessage(m, "").split("\n")).map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  let used = 0;
  for (const anchor of anchors) {
    const needle = anchor.trim().toLowerCase();
    if (needle.length <= 1) continue;
    let found = "";
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i] as string;
      if (line.toLowerCase().includes(needle)) {
        found = line.length > EXCERPT_LINE_MAX ? `${line.slice(0, EXCERPT_LINE_MAX)}…` : line;
        break;
      }
    }
    const entry = `@ancora[${anchor}]: ${found || "(nessun dettaglio nei messaggi compattati)"}`;
    if (used + entry.length > maxChars) break;
    out.push(entry);
    used += entry.length;
  }
  return out;
}

export function withProtectedExcerpts(summary: string, excerpts: readonly string[]): string {
  if (!excerpts.length) return summary;
  return `${summary}\n\nANCORE PRESERVATE (verbatim, non riassunte)\n${excerpts.join("\n")}`;
}

export function repairInstructions(missing: readonly string[], base?: string): string {
  const list = missing.join(", ");
  const head = `Il riassunto precedente ha PERSO questi riferimenti, che sono ancora attivi e vanno mantenuti espliciti: ${list}.`;
  return base ? `${base}\n${head}` : head;
}

const SUMMARY_SYSTEM = `Sei un compressore di contesto Danilov. Comprimi la conversazione in NOTAZIONE
Danilov, mai in prosa. Preserva lo stato operativo necessario a riprendere il
lavoro senza reinterpretarlo. Tre piani separati e chiusura OUTPUT:

INDICE
<concetti chiave, una parola per voce, numerati da 1>

DEFINIZIONI
@goal[current]: obiettivo corrente e sue revisioni esplicite; marca come superate le versioni precedenti
@stato[done]: lavoro completato, solo con evidenze concrete (file, tool, test o risultato osservato)
@stato[pending]: lavoro richiesto ma non ancora completato
@blocker[..]: impedimento o errore ancora aperto e relativo effetto
@vincolo[user]: preferenze, divieti e criteri imposti dall'utente
@scelta[..]: decisione=motivo
@file[..]: path, stato
@next[action]: prossima azione esatta, eseguibile e fondata nella conversazione

RELAZIONI
@R: <dipendenze e legami tra le voci>

OUTPUT: stato compatto per continuare il lavoro. Completo ma asciutto. Se una
categoria non e' presente, omettila. Non inventare fatti, evidenze, vincoli,
blocker o azioni; non trasformare intenzioni o tentativi in lavoro completato.
Ai waypoint conserva obiettivo, vincoli, attivita aperte, file in lavorazione,
decisioni, verifiche e prossimo passo. Riassumi il lavoro concluso senza
duplicarne i log. Conserva gli identificativi degli output archiviati e i
riferimenti utili a recuperarli con output_page o recall.`;

export async function summarizeMessages(
  provider: Provider,
  toSummarize: readonly Message[],
  opts: {
    readonly model: string;
    readonly maxTokens: number;
    readonly signal: AbortSignal;
    readonly previousSummary?: string;
    readonly instructions?: string;
  },
): Promise<string> {
  const transcript = toSummarize
    .map((m) => `[${m.role}] ${flattenMessage(m, "")}`)
    .join("\n\n");
  const prev = opts.previousSummary ? `Riassunto precedente:\n${opts.previousSummary}\n\n` : "";
  const extra = opts.instructions ? `Istruzioni aggiuntive: ${opts.instructions}\n\n` : "";
  const userText = `${prev}${extra}Conversazione da riassumere:\n\n${transcript}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const retry = attempt > 0
      ? "\n\nLa risposta precedente non conteneva il riassunto. Scrivi adesso soltanto il riassunto, nel formato richiesto, senza usare strumenti."
      : "";
    const result = await provider.complete({
      usagePurpose:"compaction",
      system: SUMMARY_SYSTEM,
      messages: [{ role: "user", content: [{ type: "text", text: userText + retry }] }],
      tools: [],
      model: opts.model,
      maxTokens: opts.maxTokens,
      signal: opts.signal,
    });
    const summary = result.stopReason === "end" ? result.text.trim() : "";
    if (summary || opts.signal.aborted) return summary;
  }
  return "";
}
