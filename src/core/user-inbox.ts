import type { ContentPart } from "./types.js";

export interface PendingUserMessage {
  readonly id: string;
  readonly parts: readonly ContentPart[];
  readonly queuedAt: number;
  readonly immediate?: boolean;
}

export interface PendingCompaction {
  readonly instructions?: string;
}

export interface UserInbox {
  push(input: string | readonly ContentPart[], id?: string): string;
  promote(id: string): boolean;
  readonly pending: number;
  readonly queued?: number;
  drain(): readonly PendingUserMessage[];
  onImmediate?(listener: () => void): () => void;
  requestCompact?(instructions?: string): void;
  drainCompactions?(): readonly PendingCompaction[];
  readonly pendingCompactions?: number;
}

export function createUserInbox(now: () => number = Date.now): UserInbox {
  let queue: PendingUserMessage[] = [];
  let sequence = 0;
  let compactions: PendingCompaction[] = [];
  const immediateListeners = new Set<() => void>();
  return {
    push(input, id): string {
      const parts: readonly ContentPart[] = typeof input === "string"
        ? [{ type: "text", text: input }]
        : input;
      const messageId = id ?? `inbox-${now().toString(36)}-${(++sequence).toString(36)}`;
      queue = [...queue, { id: messageId, parts, queuedAt: now() }];
      return messageId;
    },
    promote(id): boolean {
      const target = String(id || "");
      const index = queue.findIndex((message) => message.id === target);
      if (index < 0) return false;
      const selected = queue[index]!;
      queue = [{ ...selected, immediate: true }, ...queue.slice(0, index), ...queue.slice(index + 1)];
      for (const listener of [...immediateListeners]) listener();
      return true;
    },
    onImmediate(listener): () => void {
      immediateListeners.add(listener);
      if (queue.some(message => message.immediate)) listener();
      return () => { immediateListeners.delete(listener); };
    },
    requestCompact(instructions): void {
      compactions.push({ ...(instructions ? { instructions } : {}) });
    },
    drainCompactions(): readonly PendingCompaction[] {
      const pending = compactions;
      compactions = [];
      return pending;
    },
    get pendingCompactions(): number {
      return compactions.length;
    },
    get pending(): number {
      return queue.length;
    },
    drain(): readonly PendingUserMessage[] {
      if (!queue.length) return [];
      const out = queue;
      queue = [];
      return out;
    },
  };
}

export function pendingText(message: PendingUserMessage): string {
  return message.parts
    .filter((part): part is Extract<ContentPart, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}
