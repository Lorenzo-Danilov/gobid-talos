import { createUserInbox, type PendingUserMessage, type UserInbox } from "../core/user-inbox.js";
import type { ContentPart } from "../core/types.js";

export interface LiveVassalOptions {
  readonly parentSessionId?: string;
  readonly pendingWork?:()=>boolean;
  readonly appendContext?: (signal: AbortSignal) => import("../core/types.js").ToolContext;
  readonly contextSource?: Pick<import("../core/agent.js").AgentDeps, "config" | "env" | "session" | "tools">;
  readonly stop?: () => void;
  readonly wake?: () => void;
  readonly bindInbox?: (inbox: UserInbox) => void;
  readonly close?: () => void;
}

export interface LiveVassal extends LiveVassalOptions {
  readonly kingdomId: string;
  readonly slug: string;
  readonly inbox: UserInbox;
  readonly since: number;
  readonly stop?: () => void;
  stopping?: boolean;
  active?: boolean;
}

export interface DeliveryOutcome {
  readonly ok: boolean;
  readonly messageId?: string;
  readonly error?: string;
}

const kingdomKey = (kingdomId: string, slug: string): string => `${kingdomId}::${slug}`;

export class KingdomLive {
  private readonly vassals = new Map<string, LiveVassal>();
  private readonly resumes = new Map<string, AbortController>();

  beginResume(kingdomId: string, slug: string): AbortController | undefined {
    const id = kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim());
    if (this.resumes.has(id)) return undefined;
    const controller = new AbortController();
    this.resumes.set(id, controller);
    return controller;
  }

  endResume(kingdomId: string, slug: string, controller: AbortController): void {
    const id = kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim());
    if (this.resumes.get(id) === controller) this.resumes.delete(id);
  }

  resuming(kingdomId: string, slug: string): boolean {
    return this.resumes.has(kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim()));
  }

  private abortResume(id: string): boolean {
    const controller = this.resumes.get(id);
    if (!controller) return false;
    this.resumes.delete(id);
    controller.abort(new Error("collaboratore arrestato durante la ripresa"));
    return true;
  }

  register(kingdomId: string, slug: string, inbox: UserInbox, now: number = Date.now(), options: LiveVassalOptions = {}): void {
    const id = String(kingdomId || "").trim();
    const who = String(slug || "").trim();
    if (!id || !who) return;
    this.release(id, who);
    this.vassals.set(kingdomKey(id, who), { kingdomId: id, slug: who, inbox, since: now, active: true, ...options });
  }

  release(kingdomId: string, slug: string): void {
    const id = kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim());
    const live = this.vassals.get(id);
    this.vassals.delete(id);
    live?.close?.();
  }

  has(kingdomId: string, slug: string): boolean {
    return Boolean(this.vassals.get(kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim()))?.active);
  }

  hasPendingWork(kingdomId:string,slug:string):boolean{return this.vassals.get(kingdomKey(kingdomId,slug))?.pendingWork?.()??false;}

  reachable(kingdomId: string, slug: string): boolean {
    return this.vassals.has(kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim()));
  }

  contextSource(kingdomId: string, slug: string): LiveVassalOptions["contextSource"] {
    return this.vassals.get(kingdomKey(kingdomId, slug))?.contextSource;
  }

  appendTarget(callerSessionId: string, agentId: string, signal: AbortSignal): import("../core/types.js").ToolContext | undefined {
    signal.throwIfAborted();
    const owned = (live:LiveVassal):boolean => {
      if(live.contextSource?.session.id===callerSessionId)return true;
      let parent=live.parentSessionId;const seen=new Set<string>();
      while(parent&&!seen.has(parent)){if(parent===callerSessionId)return true;seen.add(parent);parent=[...this.vassals.values()].find(value=>value.contextSource?.session.id===parent)?.parentSessionId;}
      return false;
    };
    const matches=[...this.vassals.values()].filter(live=>live.active&&!live.stopping&&live.appendContext&&owned(live)&&(live.slug===agentId||live.contextSource?.session.id===agentId));
    if(matches.length!==1)return undefined;
    return matches[0]!.appendContext!(signal);
  }

  setActive(kingdomId: string, slug: string, active: boolean): void {
    const live = this.vassals.get(kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim()));
    if (live) { live.active = active; live.stopping = false; }
  }

  bindInbox(kingdomId: string, slug: string, inbox: UserInbox): DeliveryOutcome {
    const live = this.vassals.get(kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim()));
    if (!live) return { ok: false, error: "collaboratore non piu' attivo" };
    if (!live.bindInbox) return { ok: false, error: "coda esterna non disponibile" };
    try { live.bindInbox(inbox); return { ok: true }; }
    catch (err) { return { ok: false, error: (err as Error).message }; }
  }

  wake(kingdomId: string, slug: string): DeliveryOutcome {
    const live = this.vassals.get(kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim()));
    if (!live || live.stopping) return { ok: false, error: "collaboratore non piu' attivo" };
    try { live.wake?.(); return { ok: true }; }
    catch (err) { return { ok: false, error: (err as Error).message }; }
  }

  slugs(kingdomId: string): readonly string[] {
    const id = String(kingdomId || "").trim();
    return [...this.vassals.values()].filter((v) => v.kingdomId === id && v.active).map((v) => v.slug);
  }

  deliver(kingdomId: string, slug: string, text: string, messageId?: string, parts?: readonly ContentPart[], immediate = false): DeliveryOutcome {
    const body = String(text ?? "").trim();
    const content = parts ?? body;
    if (typeof content === "string" ? !content : !content.some((part) => part.type !== "text" || part.text.trim())) {
      return { ok: false, error: "messaggio vuoto" };
    }
    const live = this.vassals.get(kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim()));
    if (!live || live.stopping) return { ok: false, error: "collaboratore non piu' attivo" };
    try {
      const id = live.inbox.push(content, messageId);
      if (immediate) live.inbox.promote(id);
      live.wake?.();
      return { ok: true, messageId: id };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  compact(kingdomId: string, slug: string, instructions?: string): DeliveryOutcome {
    const live = this.vassals.get(kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim()));
    if (!live || live.stopping) return { ok: false, error: "collaboratore non piu' attivo" };
    if (!live.inbox.requestCompact) return { ok: false, error: "compattazione non disponibile per questo collaboratore" };
    try {
      live.inbox.requestCompact(instructions);
      live.wake?.();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  stop(kingdomId: string, slug: string): DeliveryOutcome {
    const id = kingdomKey(String(kingdomId || "").trim(), String(slug || "").trim());
    const live = this.vassals.get(id);
    if (this.abortResume(id)) {
      if (live && !live.stopping && live.stop) { live.stopping = true; try { live.stop(); } catch { live.stopping = false; } }
      return { ok: true };
    }
    if (!live || live.stopping) return { ok: false, error: "collaboratore non piu' attivo" };
    if (!live.active&&!live.pendingWork?.()) return { ok: false, error: "collaboratore gia' inattivo" };
    if (!live.stop) return { ok: false, error: "arresto non disponibile per questo collaboratore" };
    live.stopping = true;
    try {
      live.stop();
      return { ok: true };
    } catch (err) {
      live.stopping = false;
      return { ok: false, error: (err as Error).message };
    }
  }

  clear(kingdomId: string): void {
    const id = String(kingdomId || "").trim();
    for (const resume of [...this.resumes.keys()]) if (resume.startsWith(`${id}::`)) this.abortResume(resume);
    for (const v of [...this.vassals.values()]) if (v.kingdomId === id) this.release(v.kingdomId, v.slug);
  }

  activeWorkers(): readonly { readonly kingdomId: string; readonly slug: string }[] {
    return [...this.vassals.values()].filter(v => v.active).map(v => ({ kingdomId: v.kingdomId, slug: v.slug }));
  }

  clearAll(): void {
    for (const resume of [...this.resumes.keys()]) this.abortResume(resume);
    for (const v of [...this.vassals.values()]) this.release(v.kingdomId, v.slug);
  }
}

export const kingdomLive = new KingdomLive();


export function createWorkerInbox(): { inbox: UserInbox; bind: (inbox: UserInbox) => void; take: () => PendingUserMessage | undefined; dispose: () => void } {
  let taken: PendingUserMessage[] = [];
  let current = createUserInbox();
  const controls = createUserInbox();
  const subscriptions = new Map<() => void, () => void>();
  const inbox: UserInbox = {
    push: (input, id) => current.push(input, id),
    promote: id => current.promote(id),
    get pending() { return taken.length + current.pending; },
    get queued() { return taken.length + (current.queued ?? current.pending); },
    drain: () => { const pending = [...taken, ...current.drain()]; taken = []; return pending; },
    onImmediate(listener) {
      subscriptions.set(listener, current.onImmediate?.(listener) ?? (() => {}));
      return () => { subscriptions.get(listener)?.(); subscriptions.delete(listener); };
    },
    requestCompact: instructions => controls.requestCompact!(instructions),
    drainCompactions: () => controls.drainCompactions!(),
    get pendingCompactions() { return controls.pendingCompactions; },
  };
  return { inbox,
    take() { taken.push(...current.drain()); return taken.shift(); },
    bind(next) {
      if (next === current || next === inbox) return;
      const pending = current.drain();
      for (const off of subscriptions.values()) off();
      current = next;
      for (const message of pending) {
        current.push(message.parts, message.id);
        if (message.immediate) current.promote(message.id);
      }
      for (const listener of subscriptions.keys()) subscriptions.set(listener, current.onImmediate?.(listener) ?? (() => {}));
    },
    dispose() {
      for (const off of subscriptions.values()) off();
      subscriptions.clear();
      taken = [];
      current = createUserInbox();
      controls.drainCompactions?.();
    },
  };
}
