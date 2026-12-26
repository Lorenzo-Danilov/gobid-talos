import { errorText } from "../core/values.js";
import { unmarkPasted } from "../core/pasted-text.js";
import type { AgentEvent, ConfirmOrigin, ContentPart, EventSink } from "../core/types.js";
import { oneLine, plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { runtimeError } from "./runtime-error.js";
import type { CommandTurn } from "./chat-commands.js";

export type ChatState = "idle" | "running" | "waiting" | "done" | "error";
export type ChatConfirm = (action: string, detail: string, signal?: AbortSignal, origin?: ConfirmOrigin) => Promise<boolean>;

export interface ChatTurn extends CommandTurn { readonly line: string }

interface ChatMessage { readonly input: string | readonly ContentPart[]; readonly turn?: ChatTurn }

export interface ChatEngine {
  readonly sessionId: string;
  title(): string | null;
  run(input: string | readonly ContentPart[], sink: EventSink, signal: AbortSignal, confirm: ChatConfirm, turn?: ChatTurn): Promise<void>;
  wake?(sink: EventSink, signal: AbortSignal, confirm: ChatConfirm): Promise<void>;
  dispose?(): void;
}

export interface ParallelChat {
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly state: ChatState;
  readonly preview: string;
  readonly updatedAt: number;
  readonly queued: number;
}

export interface ParallelChatsDeps {
  readonly open: (sessionId?: string) => Promise<ChatEngine>;
  readonly confirm: (chat: ParallelChat, action: string, detail: string, signal: AbortSignal, origin?: ConfirmOrigin) => Promise<boolean>;
  readonly onEvent?: (chat: ParallelChat, event: AgentEvent) => void;
  readonly onChange?: () => void;
  readonly now?: () => number;
}

interface Entry {
  readonly engine: ChatEngine;
  readonly chat: ParallelChat;
  readonly controller: AbortController | null;
  readonly pending: readonly ChatMessage[];
  readonly reply: string;
  readonly waiting: number;
}

export const CHAT_PREFIX = "chat:";
export const MAX_PARALLEL_CHATS = 9;

export function chatIdFor(sessionId: string): string {
  return CHAT_PREFIX + sessionId;
}

export function isChatId(id: string): boolean {
  return id.startsWith(CHAT_PREFIX);
}

function inputTitle(input: string | readonly ContentPart[]): string {
  const text = typeof input === "string" ? input : input.map(part => part.type === "text" ? part.text : "").join(" ");
  return oneLine(plainText(unmarkPasted(text))).slice(0, 80);
}

function lastLine(text: string): string {
  const lines = plainText(text).split(/\r?\n/).map(line => line.replace(/[*_`]+/g, "").replace(/^[#>\-\s]+/, "").trim()).filter(Boolean);
  return oneLine(lines.at(-1) ?? "").slice(0, 160);
}

export class ParallelChats {
  private entries = new Map<string, Entry>();
  private readonly now: () => number;

  constructor(private readonly deps: ParallelChatsDeps) {
    this.now = deps.now ?? Date.now;
  }

  list(): readonly ParallelChat[] {
    return [...this.entries.values()].map(entry => entry.chat);
  }

  get(id: string): ParallelChat | undefined {
    return this.entries.get(id)?.chat;
  }

  has(sessionId: string): boolean {
    return this.entries.has(chatIdFor(sessionId));
  }

  get size(): number {
    return this.entries.size;
  }

  async open(sessionId?: string, title = ""): Promise<ParallelChat> {
    const existing = sessionId ? this.entries.get(chatIdFor(sessionId)) : undefined;
    if (existing) return existing.chat;
    if (this.entries.size >= MAX_PARALLEL_CHATS) throw new Error(`max ${MAX_PARALLEL_CHATS}`);
    const engine = await this.deps.open(sessionId);
    const id = chatIdFor(engine.sessionId);
    const already = this.entries.get(id);
    if (already) { engine.dispose?.(); return already.chat; }
    const chat: ParallelChat = { id, sessionId: engine.sessionId, title: engine.title() || title, state: "idle", preview: "", updatedAt: this.now(), queued: 0 };
    this.entries = new Map(this.entries).set(id, { engine, chat, controller: null, pending: [], reply: "", waiting: 0 });
    this.changed();
    return chat;
  }

  busy(id: string): boolean {
    return Boolean(this.entries.get(id)?.controller);
  }

  send(id: string, input: string | readonly ContentPart[], turn?: ChatTurn): { ok: boolean; error?: string } {
    const entry = this.entries.get(id);
    if (!entry) return { ok: false, error: "chat" };
    if (entry.controller) {
      this.update(id, { pending: [...entry.pending, { input, turn }] }, { queued: entry.pending.length + 1 });
      return { ok: true };
    }
    void this.run(id, { input, turn });
    return { ok: true };
  }

  wake(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry?.engine.wake || entry.controller) return false;
    void this.occupy(id, { preview: entry.chat.preview }, (engine, sink, signal, confirm) => engine.wake!(sink, signal, confirm)).catch(() => {});
    return true;
  }

  stop(id: string): { ok: boolean; error?: string } {
    const entry = this.entries.get(id);
    if (!entry?.controller) return { ok: false, error: "idle" };
    this.update(id, { pending: [] }, { queued: 0 });
    entry.controller.abort();
    return { ok: true };
  }

  refreshTitle(id: string): void {
    const entry = this.entries.get(id), title = entry?.engine.title();
    if (title && title !== entry!.chat.title) this.update(id, {}, { title });
  }

  markSeen(id: string): void {
    const entry = this.entries.get(id);
    if (entry?.chat.state === "done") this.update(id, {}, { state: "idle" });
  }

  close(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.controller?.abort();
    entry.engine.dispose?.();
    const next = new Map(this.entries);
    next.delete(id);
    this.entries = next;
    this.changed();
    return true;
  }

  closeAll(): void {
    for (const id of [...this.entries.keys()]) this.close(id);
  }

  async work<T>(id: string, preview: string, task: (sink: EventSink, signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!this.entries.has(id) || this.busy(id)) throw new Error(tr("Chat non attiva", "Chat inactive"));
    return this.occupy(id, { preview }, (_engine, sink, signal) => task(sink, signal));
  }

  private async run(id: string, { input, turn }: ChatMessage): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    const preview = inputTitle(turn?.line ?? input);
    await this.occupy(id, { title: entry.chat.title || preview, preview }, (engine, sink, signal, confirm) => engine.run(input, sink, signal, confirm, turn)).catch(() => {});
  }

  private async occupy<T>(id: string, shown: { readonly title?: string; readonly preview: string },
    task: (engine: ChatEngine, sink: EventSink, signal: AbortSignal, confirm: ChatConfirm) => Promise<T>): Promise<T> {
    const { engine } = this.entries.get(id)!;
    const controller = new AbortController();
    this.update(id, { controller, reply: "" }, { state: "running", ...shown });
    const sink: EventSink = event => this.observe(id, event);
    const confirm: ChatConfirm = async (action, detail, signal, origin) => {
      const current = this.entries.get(id);
      if (!current) return false;
      this.update(id, { waiting: current.waiting + 1 }, { state: "waiting" });
      try {
        return await this.deps.confirm(this.entries.get(id)?.chat ?? current.chat, action, detail, signal ?? controller.signal, origin);
      } finally {
        const after = this.entries.get(id);
        if (after) this.update(id, { waiting: Math.max(0, after.waiting - 1) }, after.waiting <= 1 && after.chat.state === "waiting" ? { state: after.controller ? "running" : "idle" } : {});
      }
    };
    try {
      const result = await task(engine, sink, controller.signal, confirm);
      this.release(id, controller);
      return result;
    } catch (error) {
      this.release(id, controller, runtimeError(errorText(error)));
      throw error;
    }
  }

  private release(id: string, controller: AbortController, failed?: string): void {
    const after = this.entries.get(id);
    if (!after || after.controller !== controller) return;
    const stopped = controller.signal.aborted;
    const state: ChatState = failed || after.chat.state === "error" ? "error" : stopped ? "idle" : "done";
    const preview = failed ? oneLine(failed) : lastLine(after.reply) || after.chat.preview;
    const [next, ...rest] = after.pending;
    this.update(id, { controller: null, pending: rest }, { state, preview, title: after.engine.title() || after.chat.title, queued: rest.length });
    if (next !== undefined && !stopped) void this.run(id, next);
  }

  private observe(id: string, event: AgentEvent): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (event.type === "text") this.update(id, { reply: entry.reply + event.delta }, { preview: lastLine(entry.reply + event.delta) || entry.chat.preview }, false);
    else if (event.type === "tool_call") {
      const args = event.call.input;
      const target = oneLine(String(args["path"] ?? args["command"] ?? args["pattern"] ?? args["query"] ?? ""));
      this.update(id, { reply: "" }, { preview: `${event.call.name} ${target}`.trim().slice(0, 160) });
    } else if (event.type === "error") this.update(id, {}, { state: "error", preview: oneLine(runtimeError(event.message)) });
    this.deps.onEvent?.(this.entries.get(id)?.chat ?? entry.chat, event);
  }

  private update(id: string, patch: Partial<Omit<Entry, "chat" | "engine">>, chat: Partial<Omit<ParallelChat, "id" | "sessionId">>, notify = true): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    const next: Entry = { ...entry, ...patch, chat: { ...entry.chat, ...chat, updatedAt: this.now() } };
    this.entries = new Map(this.entries).set(id, next);
    if (notify) this.changed();
  }

  private changed(): void {
    this.deps.onChange?.();
  }
}
