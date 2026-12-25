import { tr } from "./i18n.js";
import type { ContentPart } from "../core/types.js";
import { randomUUID } from "node:crypto";
import type { QueuePersistence } from "./prompt-queue-store.js";
import { unmarkPasted } from "../core/pasted-text.js";
import { pendingText, type PendingUserMessage, type UserInbox } from "../core/user-inbox.js";
import { groupTeamPrompts, teamPrompt } from "./queue-team.js";

export type PromptDelivery = "after-turn" | "during-turn" | "immediate";

export interface QueuedPrompt extends PendingUserMessage {
  readonly text: string;
  readonly delivery: PromptDelivery;
  readonly teamBatchId?: string;
}

export class PromptQueue {
  private entries: readonly QueuedPrompt[] = [];
  storageError = "";
  private storageReadable = true;
  private readonly delivered = new Map<string, string>();
  private readonly immediateListeners = new Set<() => void>();
  private pausing = false;
  private holding = false;
  readonly inbox: UserInbox;

  constructor(
    private readonly prepare: (text: string) => readonly ContentPart[] = text => [{ type: "text", text }],
    private readonly onChange: () => void = () => {},
    private readonly persistence?: QueuePersistence,
    restoreInput: (entry: QueuedPrompt) => QueuedPrompt = entry => entry,
  ) {
    try {
      const saved = persistence?.load();
      if (saved) {
        this.entries = saved.entries.map(restoreInput).map(e => ({ ...e,
          delivery: e.text.trimStart().startsWith("/") ? "after-turn" : e.delivery === "immediate" ? "during-turn" : e.delivery,
          teamBatchId: e.text.trimStart().startsWith("/") ? undefined : e.teamBatchId }));
        this.pausing = this.entries.length > 0;
        if (this.entries.length) this.persist();
      }
    } catch (error) {
      this.storageReadable = false;
      this.storageError = tr("Non riesco a recuperare i messaggi in attesa: {p0}", "Could not recover the waiting messages: {p0}", { p0: (error instanceof Error ? error.message : String(error)) });
    }
    const queue = this;
    this.inbox = {
      push(input, id) {
        const parts = typeof input === "string" ? queue.prepare(input) : input;
        return queue.add(unmarkPasted(pendingText({ id: "", parts, queuedAt: 0 })), "during-turn", parts, id).id;
      },
      promote: id => queue.sendNow(id),
      get pending() { return queue.entries.filter(e => queue.ready(e)).length; },
      get queued() { return queue.entries.length; },
      onImmediate(listener) {
        queue.immediateListeners.add(listener);
        if (queue.immediatePending) listener();
        return () => { queue.immediateListeners.delete(listener); };
      },
      drain() {
        const ready = queue.entries.filter(e => queue.ready(e));
        if (!ready.length) return [];
        const messages = groupTeamPrompts(ready);
        queue.entries = queue.entries.filter(e => !queue.ready(e));
        for (const entry of messages) queue.delivered.set(entry.id, entry.text);
        queue.changed();
        return messages.map(entry => ({ ...entry, ...(entry.delivery === "immediate" ? { immediate: true } : {}) }));
      },
    };
  }

  dispose(): void {
    this.entries = [];
    this.delivered.clear();
    this.immediateListeners.clear();
  }

  get length(): number { return this.entries.length; }
  get teamRequestCount(): number { return this.entries.filter(e => !e.text.trimStart().startsWith("/")).length; }
  get blocked(): boolean { return this.paused || this.held; }
  get paused(): boolean { return this.pausing; }
  set paused(value: boolean) {
    this.pausing = value;
    if (value) this.entries = this.entries.map(e => e.delivery === "immediate" ? { ...e, delivery: "during-turn" } : e);
    this.changed();
  }
  get held(): boolean { return this.holding; }
  set held(value: boolean) { this.holding = value; this.notifyImmediate(); }
  private get immediatePending(): boolean { return !this.held && this.entries.some(e => e.delivery === "immediate"); }
  private ready(entry: QueuedPrompt): boolean {
    return !this.held && (entry.delivery === "immediate" || (!this.paused && entry.delivery === "during-turn"));
  }
  private notifyImmediate(): void {
    if (this.immediatePending) for (const listener of this.immediateListeners) listener();
  }
  items(): readonly QueuedPrompt[] { return this.entries; }
  get(id: string): QueuedPrompt | undefined { return this.entries.find(e => e.id === id); }

  private persist(): void {
    if (!this.storageReadable) return;
    try { this.persistence?.save({ entries: this.entries, paused: this.paused }); this.storageError = ""; }
    catch (error) { this.storageError = tr("I messaggi in attesa non sono stati salvati: {p0}", "The waiting messages were not saved: {p0}", { p0: (error instanceof Error ? error.message : String(error)) }); }
  }
  private changed(): void { this.persist(); this.onChange(); }

  add(text: string, delivery: PromptDelivery = "after-turn", parts = this.prepare(text), id?: string): QueuedPrompt {
    if (!text.trim()) throw new Error(tr("Il messaggio non può essere vuoto.", "The message cannot be empty."));
    if (text.trimStart().startsWith("/")) delivery = "after-turn";
    const entry = { id: id ?? `queued-${randomUUID()}`, text, parts, delivery, queuedAt: Date.now() };
    if (this.get(entry.id)) throw new Error(tr("Questo messaggio è già in attesa.", "This message is already waiting."));
    this.entries = [...this.entries, entry];
    this.changed();
    this.notifyImmediate();
    return entry;
  }

  update(id: string, text: string): boolean {
    if (!this.get(id)) return false;
    if (!text.trim()) throw new Error(tr("Il messaggio non può essere vuoto. Per toglierlo usa Elimina.", "The message cannot be empty. Use Delete to remove it."));
    const parts = this.prepare(text);
    this.entries = this.entries.map(e => e.id === id ? { ...e, text, parts,
      teamBatchId: text.trimStart().startsWith("/") ? undefined : e.teamBatchId,
      delivery: text.trimStart().startsWith("/") ? "after-turn" : e.delivery } : e);
    this.changed();
    return true;
  }

  remove(id: string): boolean {
    if (!this.get(id)) return false;
    this.entries = this.entries.filter(e => e.id !== id);
    this.changed();
    return true;
  }

  recallLast(): QueuedPrompt | undefined {
    const entry = this.entries[this.entries.length - 1];
    if (!entry) return undefined;
    this.entries = this.entries.slice(0, -1);
    this.changed();
    return entry;
  }

  move(id: string, offset: number): boolean {
    const from = this.entries.findIndex(e => e.id === id);
    if (from < 0) return false;
    const to = Math.max(0, Math.min(this.entries.length - 1, from + offset));
    const entries = [...this.entries];
    const [entry] = entries.splice(from, 1);
    entries.splice(to, 0, entry!);
    this.entries = entries;
    this.changed();
    return true;
  }

  moveFirst(id: string): boolean { return this.move(id, -this.entries.length); }

  setDelivery(id: string, delivery: PromptDelivery): boolean {
    const entry = this.get(id);
    if (!entry || (delivery !== "after-turn" && entry.text.trimStart().startsWith("/"))) return false;
    this.entries = this.entries.map(e => e.id === id ? { ...e, delivery, teamBatchId: undefined } : e);
    this.changed();
    this.notifyImmediate();
    return true;
  }

  sendNow(id: string): boolean {
    if (!this.get(id) || this.get(id)!.text.trimStart().startsWith("/")) return false;
    this.moveFirst(id);
    return this.setDelivery(id, "immediate");
  }

  sendToTeam(): boolean {
    if (this.teamRequestCount < 3) return false;
    const teamBatchId = `team-${randomUUID()}`;
    this.entries = this.entries.map(e => e.text.trimStart().startsWith("/") ? e
      : { ...e, delivery: "immediate", teamBatchId });
    this.changed();
    this.notifyImmediate();
    return true;
  }

  takeNext(): QueuedPrompt | undefined {
    if (this.held) return undefined;
    const first = this.entries.find(e => e.delivery === "immediate") ?? (!this.paused ? this.entries[0] : undefined);
    if (!first) return undefined;
    const group = first.teamBatchId ? this.entries.filter(e => e.teamBatchId === first.teamBatchId) : [first];
    const message = first.teamBatchId ? teamPrompt(group) : first;
    const ids = new Set(group.map(e => e.id));
    this.entries = this.entries.filter(e => !ids.has(e.id));
    this.changed();
    return message;
  }

  acknowledge(id: string): string | undefined {
    const text = this.delivered.get(id);
    this.delivered.delete(id);
    return text;
  }
}
