import { createHash } from "node:crypto";

export const MESSAGE_THREADS_BETA = "message-threads-2026-08-12";
const THREAD_ERRORS = new Set(["thread_not_found", "thread_already_continued", "thread_continue_in_flight", "thread_fingerprint_mismatch", "thread_unsupported_request"]);
const MAX_THREADS = 16;
const MAX_FIXED_BREAKPOINTS = 3;

type Body = Readonly<Record<string, unknown>>;
interface Message { readonly role?: string; readonly content?: unknown }
interface Stored { readonly id: string; readonly fixed: string; readonly messages: readonly string[]; readonly reply: string; readonly replayed: boolean }
export interface ThreadRequest { readonly body: Body; readonly fixed: string; readonly messages: readonly string[]; readonly continues?: Stored; readonly replayed: boolean }

const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value) ?? "").digest("base64");

export function wantsMessageThreads(env: NodeJS.ProcessEnv): boolean {
  return /^(1|true|on|yes)$/i.test((env["TALOS_ANTHROPIC_THREADS"] ?? "").trim());
}

function withoutBreakpoints(message: Message): Message {
  if (!Array.isArray(message.content)) return message;
  return { ...message, content: message.content.map((block: Record<string, unknown>) => { const { cache_control: _cache, ...rest } = block; return rest; }) };
}

function breakpoints(blocks: unknown): readonly unknown[] {
  return Array.isArray(blocks) ? blocks.map((block: Record<string, unknown> | null) => block?.["cache_control"]).filter(Boolean) : [];
}

export function threadErrorCode(detail: string): string | undefined {
  try {
    const error = (JSON.parse(detail) as { error?: { details?: { error_code?: unknown } } }).error, code = String(error?.details?.error_code ?? "");
    return THREAD_ERRORS.has(code) ? code : undefined;
  } catch { return undefined; }
}

export class MessageThreads {
  private stored: readonly Stored[] = [];
  private refused = false;

  plan(body: Body, betas: string, replayed = false): ThreadRequest | undefined {
    if (this.refused || breakpoints(body["system"]).length + breakpoints(body["tools"]).length > MAX_FIXED_BREAKPOINTS) return undefined;
    const original = body["messages"] as readonly Message[], cache = original.flatMap(message => breakpoints(message.content)).at(-1);
    const messages = original.map(withoutBreakpoints), digests = messages.map(digest);
    const { messages: _messages, max_tokens: _max, stream: _stream, metadata: _metadata, ...rest } = body;
    const fixed = digest([rest, cache, betas]), base = { ...body, ...(cache ? { cache_control: cache } : {}) };
    const continues = replayed ? undefined : this.stored.find(thread => thread.fixed === fixed && digests.length > thread.messages.length + 1
      && thread.messages.every((message, index) => message === digests[index])
      && messages[thread.messages.length]!.role === "assistant" && digest(messages[thread.messages.length]!.content) === thread.reply);
    if (!continues) return { body: { ...base, messages, thread: { type: "create" } }, fixed, messages: digests, replayed };
    this.stored = this.stored.filter(thread => thread !== continues);
    const { system: _system, tools: _tools, ...light } = base as Record<string, unknown>;
    return { body: { ...light, messages: messages.slice(continues.messages.length + 1), thread: { type: "continue", previous_message_id: continues.id } }, fixed, messages: digests, continues, replayed: false };
  }

  record(request: ThreadRequest, id: string, reply: readonly unknown[]): void {
    this.stored = [...this.stored, { id, fixed: request.fixed, messages: request.messages, reply: digest(reply), replayed: request.replayed }].slice(-MAX_THREADS);
  }

  recover(request: ThreadRequest, detail: string): "replay" | "without-thread" | undefined {
    const code = threadErrorCode(detail);
    if (!code) return undefined;
    if (code !== "thread_unsupported_request" && request.continues && !request.continues.replayed) return "replay";
    this.refused = true;
    return "without-thread";
  }
}
