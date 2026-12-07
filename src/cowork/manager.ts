import { randomUUID } from "node:crypto";
import { hostname, userInfo } from "node:os";
import type { AgentEvent } from "../core/types.js";
import { CoworkStore } from "./store.js";
import { CoworkSyncChannel } from "./sync.js";
import { CoworkEngine, type ConfirmFn } from "./engine-bridge.js";
import {
  CoworkError,
  type AgentEventPayload,
  type CoworkMember,
  type CoworkMessage,
  type CoworkPresence,
  type CoworkRole,
  type CoworkSession,
  type CoworkSyncEvent,
  type CoworkWorkspace,
  type CoworkWorkspacePatch,
  type MessageAppendedPayload,
  type PresencePayload,
} from "./types.js";

export interface CoworkIdentity {
  readonly memberId: string;
  readonly displayName: string;
  readonly userId?: string;
  readonly clientId: string;
}

export function localIdentity(overrides: Partial<CoworkIdentity> = {}): CoworkIdentity {
  let name = "utente";
  try {
    name = userInfo().username || name;
  } catch {
  }
  const memberId = overrides.memberId ?? `m-${name}@${safeHost()}`;
  return {
    memberId,
    displayName: overrides.displayName ?? name,
    userId: overrides.userId,
    clientId: overrides.clientId ?? `c-${process.pid}-${randomUUID().slice(0, 8)}`,
  };
}

function safeHost(): string {
  try {
    return hostname();
  } catch {
    return "local";
  }
}

export interface ManagerOptions {
  readonly baseDir?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly confirm?: ConfirmFn;
  readonly defaultModel?: string;
}

export class CoworkManager {
  private readonly store: CoworkStore;
  private readonly env: NodeJS.ProcessEnv;
  private readonly confirm: ConfirmFn;
  private readonly defaultModel: string;
  private readonly channels = new Map<string, CoworkSyncChannel>();
  private readonly engines = new Map<string, CoworkEngine>();
  private readonly presence = new Map<string, Map<string, CoworkPresence>>();

  constructor(
    readonly identity: CoworkIdentity,
    opts: ManagerOptions = {},
  ) {
    this.env = opts.env ?? process.env;
    this.store = new CoworkStore(opts.baseDir, this.env);
    this.confirm = opts.confirm ?? (async () => false);
    this.defaultModel = opts.defaultModel ?? this.env["TALOS_MODEL"] ?? "anthropic/claude-sonnet-4-6";
  }


  listWorkspaces(includeArchived = false): CoworkWorkspace[] {
    return this.store.listWorkspaces(includeArchived);
  }

  getWorkspace(id: string): CoworkWorkspace | null {
    return this.store.getWorkspace(id);
  }

  createWorkspace(input: { name: string; root: string; model?: string }): CoworkWorkspace {
    const now = Date.now();
    const owner: CoworkMember = {
      id: this.identity.memberId,
      displayName: this.identity.displayName,
      userId: this.identity.userId,
      role: "owner",
      joinedAt: now,
    };
    const ws: CoworkWorkspace = {
      id: `ws-${now.toString(36)}-${randomUUID().slice(0, 6)}`,
      name: input.name,
      root: input.root,
      model: input.model ?? this.defaultModel,
      members: [owner],
      createdBy: this.identity.memberId,
      createdAt: now,
      updatedAt: now,
      archived: false,
    };
    this.store.putWorkspace(ws);
    this.channel(ws.id).publish("workspace_created", ws);
    return ws;
  }

  updateWorkspace(id: string, patch: CoworkWorkspacePatch): CoworkWorkspace {
    const cur = this.store.requireWorkspace(id);
    this.assertRole(cur, ["owner", "editor"]);
    const next: CoworkWorkspace = {
      ...cur,
      name: patch.name ?? cur.name,
      model: patch.model ?? cur.model,
      archived: patch.archived ?? cur.archived,
      updatedAt: Date.now(),
    };
    this.store.putWorkspace(next);
    this.channel(id).publish(patch.archived ? "workspace_archived" : "workspace_updated", next);
    return next;
  }

  joinWorkspace(id: string, role: CoworkRole = "editor", member?: Partial<CoworkMember>): CoworkWorkspace {
    const cur = this.store.requireWorkspace(id);
    const m: CoworkMember = {
      id: member?.id ?? this.identity.memberId,
      displayName: member?.displayName ?? this.identity.displayName,
      userId: member?.userId ?? this.identity.userId,
      role: member?.role ?? role,
      joinedAt: Date.now(),
    };
    const exists = cur.members.some((x) => x.id === m.id);
    const members = exists ? cur.members.map((x) => (x.id === m.id ? m : x)) : [...cur.members, m];
    const next: CoworkWorkspace = { ...cur, members, updatedAt: Date.now() };
    this.store.putWorkspace(next);
    this.channel(id).publish("member_joined", next);
    return next;
  }

  leaveWorkspace(id: string, memberId = this.identity.memberId): CoworkWorkspace {
    const cur = this.store.requireWorkspace(id);
    const next: CoworkWorkspace = {
      ...cur,
      members: cur.members.filter((m) => m.id !== memberId),
      updatedAt: Date.now(),
    };
    this.store.putWorkspace(next);
    this.channel(id).publish("member_left", next);
    return next;
  }


  listSessions(workspaceId: string, includeArchived = false): CoworkSession[] {
    return this.store.listSessions(workspaceId, includeArchived);
  }

  getSession(workspaceId: string, sessionId: string): CoworkSession | null {
    return this.store.getSession(workspaceId, sessionId);
  }

  createSession(workspaceId: string, input: { title?: string; model?: string } = {}): CoworkSession {
    const ws = this.store.requireWorkspace(workspaceId);
    this.assertRole(ws, ["owner", "editor"]);
    const now = Date.now();
    const session: CoworkSession = {
      id: `s-${now.toString(36)}`,
      workspaceId,
      title: input.title ?? "Nuova sessione",
      model: input.model ?? ws.model,
      createdBy: this.identity.memberId,
      createdAt: now,
      updatedAt: now,
      contributors: [this.identity.memberId],
      archived: false,
    };
    this.store.putSession(session);
    this.channel(workspaceId).publish("session_created", session);
    return session;
  }

  updateSession(workspaceId: string, sessionId: string, patch: { title?: string; model?: string; archived?: boolean }): CoworkSession {
    const cur = this.store.requireSession(workspaceId, sessionId);
    const next: CoworkSession = {
      ...cur,
      title: patch.title ?? cur.title,
      model: patch.model ?? cur.model,
      archived: patch.archived ?? cur.archived,
      updatedAt: Date.now(),
    };
    this.store.putSession(next);
    this.channel(workspaceId).publish(patch.archived ? "session_archived" : "session_updated", next);
    return next;
  }

  listMessages(workspaceId: string, sessionId: string): CoworkMessage[] {
    return this.store.listMessages(workspaceId, sessionId);
  }


  promptSession(
    workspaceId: string,
    sessionId: string,
    text: string,
    onEvent?: (event: AgentEvent) => void,
  ): { done: Promise<void>; abort: () => void } {
    const ws = this.store.requireWorkspace(workspaceId);
    this.assertRole(ws, ["owner", "editor"]);
    const session = this.store.requireSession(workspaceId, sessionId);

    const userMsg: CoworkMessage = {
      role: "user",
      text,
      authorId: this.identity.memberId,
      ts: Date.now(),
    };
    this.store.appendMessage(workspaceId, sessionId, userMsg);
    this.publishMessage(workspaceId, sessionId, userMsg);
    this.touchContributor(session);

    const engine = this.engineFor(ws, session);

    let assistantText = "";
    const handle = engine.prompt(text, (event) => {
      if (event.type === "text") assistantText += event.delta;
      this.publishAgentEvent(workspaceId, sessionId, event);
      onEvent?.(event);
      if (event.type === "done" || event.type === "error") {
        const finalText = assistantText.trim();
        if (finalText) {
          const assistantMsg: CoworkMessage = { role: "assistant", text: finalText, ts: Date.now() };
          this.store.appendMessage(workspaceId, sessionId, assistantMsg);
          this.publishMessage(workspaceId, sessionId, assistantMsg);
        }
      }
    });
    return { done: handle.done, abort: () => handle.abort() };
  }

  private engineFor(ws: CoworkWorkspace, session: CoworkSession): CoworkEngine {
    const key = `${ws.id}/${session.id}`;
    let engine = this.engines.get(key);
    if (!engine) {
      engine = CoworkEngine.for(ws, session, this.confirm, this.env);
      this.engines.set(key, engine);
    }
    return engine;
  }

  private touchContributor(session: CoworkSession): void {
    if (session.contributors.includes(this.identity.memberId)) return;
    const next: CoworkSession = {
      ...session,
      contributors: [...session.contributors, this.identity.memberId],
      updatedAt: Date.now(),
    };
    this.store.putSession(next);
  }


  announcePresence(workspaceId: string, activeSessionId: string | null, status: CoworkPresence["status"] = "online"): CoworkPresence {
    const presence: CoworkPresence = {
      memberId: this.identity.memberId,
      displayName: this.identity.displayName,
      clientId: this.identity.clientId,
      activeSessionId,
      status,
      lastSeen: Date.now(),
    };
    this.recordPresence(workspaceId, presence);
    this.channel(workspaceId).publish("presence", { presence } satisfies PresencePayload);
    return presence;
  }

  listPresence(workspaceId: string): CoworkPresence[] {
    const map = this.presence.get(workspaceId);
    if (!map) return [];
    const cutoff = Date.now() - 60_000;
    return [...map.values()].filter((p) => p.status !== "offline" && p.lastSeen >= cutoff);
  }

  private recordPresence(workspaceId: string, presence: CoworkPresence): void {
    let map = this.presence.get(workspaceId);
    if (!map) {
      map = new Map();
      this.presence.set(workspaceId, map);
    }
    const key = `${presence.memberId}@${presence.clientId}`;
    if (presence.status === "offline") map.delete(key);
    else map.set(key, presence);
  }


  private channel(workspaceId: string): CoworkSyncChannel {
    let ch = this.channels.get(workspaceId);
    if (!ch) {
      ch = new CoworkSyncChannel(workspaceId, this.store.syncFile(workspaceId), this.identity.clientId);
      ch.subscribe((ev) => this.onRemoteEvent(ev));
      this.channels.set(workspaceId, ch);
    }
    return ch;
  }

  subscribe(workspaceId: string, listener: (event: CoworkSyncEvent) => void): () => void {
    return this.channel(workspaceId).subscribe(listener);
  }

  private onRemoteEvent(ev: CoworkSyncEvent): void {
    if (ev.type === "presence") {
      this.recordPresence(ev.workspaceId, (ev.payload as PresencePayload).presence);
    }
  }

  private publishMessage(workspaceId: string, sessionId: string, message: CoworkMessage): void {
    this.channel(workspaceId).publish("message_appended", { sessionId, message } satisfies MessageAppendedPayload);
  }

  private publishAgentEvent(workspaceId: string, sessionId: string, event: AgentEvent): void {
    this.channel(workspaceId).publish("agent_event", { sessionId, event } satisfies AgentEventPayload);
  }


  private assertRole(ws: CoworkWorkspace, allowed: readonly CoworkRole[]): void {
    const me = ws.members.find((m) => m.id === this.identity.memberId);
    const role = me?.role ?? (ws.members.length === 0 ? "owner" : "viewer");
    if (!allowed.includes(role)) {
      throw new CoworkError(`operazione non consentita per il ruolo "${role}"`, "permission_denied");
    }
  }


  abortAll(): void {
    for (const e of this.engines.values()) e.abort();
  }

  dispose(): void {
    this.abortAll();
    for (const ch of this.channels.values()) ch.close();
    this.channels.clear();
    this.engines.clear();
    this.presence.clear();
  }
}
