import type { AgentEvent } from "../core/types.js";
import { CoworkManager } from "./manager.js";
import type {
  CoworkMessage,
  CoworkPresence,
  CoworkRole,
  CoworkSession,
  CoworkSyncEvent,
  CoworkWorkspace,
  CoworkWorkspacePatch,
} from "./types.js";

export interface CoworkIpcApi {
  "workspace.list": (p: { includeArchived?: boolean }) => CoworkWorkspace[];
  "workspace.get": (p: { id: string }) => CoworkWorkspace | null;
  "workspace.create": (p: { name: string; root: string; model?: string }) => CoworkWorkspace;
  "workspace.update": (p: { id: string; patch: CoworkWorkspacePatch }) => CoworkWorkspace;
  "workspace.join": (p: { id: string; role?: CoworkRole }) => CoworkWorkspace;
  "workspace.leave": (p: { id: string; memberId?: string }) => CoworkWorkspace;
  "session.list": (p: { workspaceId: string; includeArchived?: boolean }) => CoworkSession[];
  "session.get": (p: { workspaceId: string; sessionId: string }) => CoworkSession | null;
  "session.create": (p: { workspaceId: string; title?: string; model?: string }) => CoworkSession;
  "session.update": (p: {
    workspaceId: string;
    sessionId: string;
    patch: { title?: string; model?: string; archived?: boolean };
  }) => CoworkSession;
  "session.messages": (p: { workspaceId: string; sessionId: string }) => CoworkMessage[];
  "session.prompt": (p: { workspaceId: string; sessionId: string; text: string }) => { runId: string };
  "session.abort": (p: { runId: string }) => { ok: boolean };
  "presence.announce": (p: {
    workspaceId: string;
    activeSessionId: string | null;
    status?: CoworkPresence["status"];
  }) => CoworkPresence;
  "presence.list": (p: { workspaceId: string }) => CoworkPresence[];
  "sync.open": (p: { workspaceId: string }) => { ok: boolean };
  "sync.close": (p: { workspaceId: string }) => { ok: boolean };
}

export type CoworkIpcMethod = keyof CoworkIpcApi;

export type IpcPush = (channel: string, payload: unknown) => void;

export function agentChannel(workspaceId: string, sessionId: string): string {
  return `agent:${workspaceId}/${sessionId}`;
}

export function syncChannel(workspaceId: string): string {
  return `sync:${workspaceId}`;
}

export interface AgentPush {
  readonly runId: string;
  readonly event: AgentEvent;
}

export function createCoworkIpc(manager: CoworkManager, push: IpcPush) {
  const runs = new Map<string, () => void>();
  const subscriptions = new Map<string, () => void>();
  let runCounter = 0;

  const handlers: { [K in CoworkIpcMethod]: (p: Parameters<CoworkIpcApi[K]>[0]) => ReturnType<CoworkIpcApi[K]> } = {
    "workspace.list": (p) => manager.listWorkspaces(p.includeArchived),
    "workspace.get": (p) => manager.getWorkspace(p.id),
    "workspace.create": (p) => manager.createWorkspace(p),
    "workspace.update": (p) => manager.updateWorkspace(p.id, p.patch),
    "workspace.join": (p) => manager.joinWorkspace(p.id, p.role),
    "workspace.leave": (p) => manager.leaveWorkspace(p.id, p.memberId),
    "session.list": (p) => manager.listSessions(p.workspaceId, p.includeArchived),
    "session.get": (p) => manager.getSession(p.workspaceId, p.sessionId),
    "session.create": (p) => manager.createSession(p.workspaceId, { title: p.title, model: p.model }),
    "session.update": (p) => manager.updateSession(p.workspaceId, p.sessionId, p.patch),
    "session.messages": (p) => manager.listMessages(p.workspaceId, p.sessionId),
    "session.prompt": (p) => {
      runCounter += 1;
      const runId = `run-${Date.now().toString(36)}-${runCounter}`;
      const ch = agentChannel(p.workspaceId, p.sessionId);
      const { done, abort } = manager.promptSession(p.workspaceId, p.sessionId, p.text, (event) => {
        push(ch, { runId, event } satisfies AgentPush);
      });
      runs.set(runId, abort);
      void done.finally(() => runs.delete(runId));
      return { runId };
    },
    "session.abort": (p) => {
      const abort = runs.get(p.runId);
      if (abort) abort();
      return { ok: Boolean(abort) };
    },
    "presence.announce": (p) => manager.announcePresence(p.workspaceId, p.activeSessionId, p.status),
    "presence.list": (p) => manager.listPresence(p.workspaceId),
    "sync.open": (p) => {
      if (!subscriptions.has(p.workspaceId)) {
        const ch = syncChannel(p.workspaceId);
        const unsub = manager.subscribe(p.workspaceId, (event: CoworkSyncEvent) => push(ch, event));
        subscriptions.set(p.workspaceId, unsub);
      }
      return { ok: true };
    },
    "sync.close": (p) => {
      const unsub = subscriptions.get(p.workspaceId);
      if (unsub) {
        unsub();
        subscriptions.delete(p.workspaceId);
      }
      return { ok: Boolean(unsub) };
    },
  };

  return {
    async handle<K extends CoworkIpcMethod>(method: K, params: Parameters<CoworkIpcApi[K]>[0]): Promise<ReturnType<CoworkIpcApi[K]>> {
      const fn = handlers[method] as (p: unknown) => unknown;
      if (typeof fn !== "function") {
        throw new Error(`metodo IPC Cowork sconosciuto: ${String(method)}`);
      }
      return fn(params) as ReturnType<CoworkIpcApi[K]>;
    },
    dispose(): void {
      for (const abort of runs.values()) abort();
      runs.clear();
      for (const unsub of subscriptions.values()) unsub();
      subscriptions.clear();
    },
  };
}

export type CoworkIpcBridge = ReturnType<typeof createCoworkIpc>;
