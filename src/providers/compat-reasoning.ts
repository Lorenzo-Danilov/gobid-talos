import { nativeContentDigest } from "../core/native-content-digest.js";
import type { ContentPart, Message, NativeModelContent } from "../core/types.js";
import { isRecord } from "../core/values.js";

export type ReasoningReplay = "sent" | "required" | "refused";

type Detail = Readonly<Record<string, unknown>>;

const MAX_REASONING_CHARS = 4 * 1024 * 1024;
const REASONING_FIELDS: readonly string[] = ["reasoning", "reasoning_content", "reasoning_details"];
const REASONING_REQUIRED = /reasoning(?:_content|_details)?\b[^]*(?:must be|passed? back|missing|required)|missing[^]*reasoning(?:_content|_details)?\b/i;
const CONTEXT_LIMIT = /context.{0,20}(?:length|window|limit)|too long|too many tokens|maximum.{0,20}tokens/i;
const JOINED_FIELDS: readonly string[] = ["text", "summary", "data"];
const replays = new Map<string, ReasoningReplay>();

export class CompatReasoningCollector {
  private field: "reasoning" | "reasoning_content" | undefined;
  private text = "";
  private details: readonly Detail[] = [];
  private size = 0;

  push(delta: Readonly<Record<string, unknown>> | undefined): void {
    const field = typeof delta?.["reasoning"] === "string" && delta["reasoning"] ? "reasoning"
      : typeof delta?.["reasoning_content"] === "string" && delta["reasoning_content"] ? "reasoning_content" : undefined;
    if (field) {
      const chunk = String(delta![field]);
      this.field ??= field;
      this.text += chunk;
      this.size += chunk.length;
    }
    const details = delta?.["reasoning_details"];
    if (Array.isArray(details)) for (const detail of details) if (isRecord(detail)) {
      this.details = joinDetail(this.details, detail);
      this.size += JSON.stringify(detail).length;
    }
  }

  finish(scope: string, model: string, content: readonly ContentPart[]): NativeModelContent | undefined {
    if (!content.length || this.size > MAX_REASONING_CHARS) return undefined;
    const blocks = [
      ...(this.field ? [{ type: "reasoning", field: this.field, text: this.text }] : []),
      ...(this.details.length ? [{ type: "reasoning_details", details: this.details }] : []),
    ];
    return blocks.length ? { format: "compat", scope, model, contentDigest: nativeContentDigest(content), blocks } : undefined;
  }
}

export function compatScope(baseUrl: string): string {
  try { return new URL(baseUrl).host; } catch { return baseUrl; }
}

export function reasoningReplay(scope: string, model: string): ReasoningReplay {
  return replays.get(scope + "\n" + model) ?? "sent";
}

export function rememberReasoningReplay(scope: string, model: string, replay: ReasoningReplay): void {
  replays.set(scope + "\n" + model, replay);
}

export function nextReasoningReplay(current: ReasoningReplay, status: number, detail: string, attached: boolean): ReasoningReplay | undefined {
  if (![400, 422].includes(status) || current === "refused" || CONTEXT_LIMIT.test(detail)) return undefined;
  if (current === "sent" && REASONING_REQUIRED.test(detail)) return "required";
  return attached ? "refused" : undefined;
}

export function carriesReasoning(messages: readonly unknown[]): boolean {
  return messages.some(message => isRecord(message) && message["role"] === "assistant" && REASONING_FIELDS.some(field => field in message));
}

export function replayedReasoning(message: Message, scope: string, model: string, replay: ReasoningReplay): Readonly<Record<string, unknown>> {
  if (message.role !== "assistant" || replay === "refused") return {};
  const native = message.nativeContent;
  const own = native?.format === "compat" && native.scope === scope && native.model === model && Array.isArray(native.blocks) ? native.blocks : [];
  const details = own.find(block => block["type"] === "reasoning_details")?.["details"];
  if (Array.isArray(details)) return { reasoning_details: details };
  const block = own.find(item => item["type"] === "reasoning" && typeof item["text"] === "string");
  if (block && (block["field"] === "reasoning" || block["field"] === "reasoning_content")) return { [block["field"]]: block["text"] };
  return replay === "required" ? { reasoning_content: "" } : {};
}

export function compatReasoningText(message: Message): string {
  const native = message.nativeContent;
  if (message.role !== "assistant" || native?.format !== "compat" || !Array.isArray(native.blocks)) return "";
  const block = native.blocks.find(item => item["type"] === "reasoning");
  return typeof block?.["text"] === "string" ? block["text"] : "";
}

function joinDetail(details: readonly Detail[], next: Detail): readonly Detail[] {
  const last = details.at(-1);
  if (!last || last["type"] !== next["type"] || last["index"] !== next["index"]) return [...details, { ...next }];
  const filled = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== null && value !== undefined));
  const joined = JOINED_FIELDS.filter(key => typeof last[key] === "string" && typeof next[key] === "string")
    .map(key => [key, String(last[key]) + String(next[key])]);
  return [...details.slice(0, -1), { ...last, ...filled, ...Object.fromEntries(joined) }];
}
