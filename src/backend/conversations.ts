import { appendFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Session } from "../core/session.js";
import { newId } from "./crypto.js";
import { HttpError, type Conversation, type ConversationMessage } from "./types.js";
import type { Message } from "../core/types.js";

type ConvEntry =
  | (Conversation & { readonly op?: "upsert" })
  | { readonly op: "delete"; readonly id: string };

function isConversationDelete(e: ConvEntry): e is { op: "delete"; id: string } {
  return (e as { op?: string }).op === "delete";
}

export class ConversationStore {
  private readonly byId = new Map<string, Conversation>();

  private constructor(
    private readonly file: string,
    private readonly sessionDir: string,
  ) {}

  static open(dataDir: string, sessionDir: string): ConversationStore {
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(sessionDir, { recursive: true });
    const store = new ConversationStore(join(dataDir, "conversations.jsonl"), sessionDir);
    if (existsSync(store.file)) {
      const raw = readFileSync(store.file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const e = JSON.parse(line) as ConvEntry;
          if (isConversationDelete(e)) store.byId.delete(e.id);
          else store.byId.set(e.id, conversationOf(e as Conversation & { op?: string }));
        } catch { }
      }
    }
    return store;
  }

  create(userId: string, opts: { title?: string; model: string }): Conversation {
    const id = `s-${newId("conv").split("_")[1]}`;
    Session.create(this.sessionDir, id);
    const now = Date.now();
    const conv: Conversation = {
      id,
      userId,
      title: (opts.title ?? "Nuova conversazione").slice(0, 200),
      model: opts.model,
      createdAt: now,
      updatedAt: now,
    };
    this.persist(conv);
    return conv;
  }

  listFor(userId: string): Conversation[] {
    return [...this.byId.values()]
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  require(id: string, userId: string): Conversation {
    const conv = this.byId.get(id);
    if (!conv) throw new HttpError(404, "conversazione non trovata", "not_found");
    if (conv.userId !== userId) throw new HttpError(403, "accesso negato", "forbidden");
    return conv;
  }

  rename(id: string, userId: string, title: string): Conversation {
    const conv = this.require(id, userId);
    const next = { ...conv, title: title.slice(0, 200), updatedAt: Date.now() };
    this.persist(next);
    return next;
  }

  touch(id: string): void {
    const conv = this.byId.get(id);
    if (!conv) return;
    this.persist({ ...conv, updatedAt: Date.now() });
  }

  delete(id: string, userId: string): void {
    this.require(id, userId);
    this.byId.delete(id);
    appendFileSync(this.file, JSON.stringify({ op: "delete", id }) + "\n", "utf8");
  }

  openSession(id: string): Session {
    return Session.load(this.sessionDir, id);
  }

  messages(id: string, userId: string): ConversationMessage[] {
    this.require(id, userId);
    const session = Session.load(this.sessionDir, id);
    return session.history().map(projectMessage).filter((m): m is ConversationMessage => m !== null);
  }

  private persist(conv: Conversation): void {
    this.byId.set(conv.id, conv);
    appendFileSync(this.file, JSON.stringify({ ...conv, op: "upsert" }) + "\n", "utf8");
  }
}

function conversationOf(e: Conversation & { op?: string }): Conversation {
  const { op, ...conv } = e as Conversation & { op?: string };
  void op;
  return conv;
}

function projectMessage(m: Message): ConversationMessage | null {
  if (m.role === "system") return null;
  const text = m.content
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("")
    .trim();
  const toolCalls = m.content
    .filter((p) => p.type === "tool_call")
    .map((p) => {
      const c = p as { id: string; name: string; input: unknown };
      return { id: c.id, name: c.name, input: c.input };
    });
  const toolResults = m.content
    .filter((p) => p.type === "tool_result")
    .map((p) => {
      const r = p as { callId: string; output: string; isError: boolean };
      return { callId: r.callId, output: r.output, isError: r.isError };
    });
  if (!text && !toolCalls.length && !toolResults.length) return null;
  return {
    role: m.role,
    text,
    ...(toolCalls.length ? { toolCalls } : {}),
    ...(toolResults.length ? { toolResults } : {}),
    ts: Date.now(),
  };
}
