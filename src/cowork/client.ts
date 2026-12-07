import type { AgentPush, CoworkIpcApi, CoworkIpcMethod } from "./ipc.js";
import { agentChannel, syncChannel } from "./ipc.js";
import type { CoworkSyncEvent } from "./types.js";

export interface IpcTransport {
  invoke<K extends CoworkIpcMethod>(method: K, params: Parameters<CoworkIpcApi[K]>[0]): Promise<ReturnType<CoworkIpcApi[K]>>;
  on(channel: string, cb: (payload: unknown) => void): () => void;
}

export function createCoworkClient(transport: IpcTransport) {
  const call = <K extends CoworkIpcMethod>(m: K, p: Parameters<CoworkIpcApi[K]>[0]) => transport.invoke(m, p);

  return {
    listWorkspaces: (includeArchived = false) => call("workspace.list", { includeArchived }),
    getWorkspace: (id: string) => call("workspace.get", { id }),
    createWorkspace: (name: string, root: string, model?: string) => call("workspace.create", { name, root, model }),
    updateWorkspace: (id: string, patch: Parameters<CoworkIpcApi["workspace.update"]>[0]["patch"]) =>
      call("workspace.update", { id, patch }),
    joinWorkspace: (id: string, role?: Parameters<CoworkIpcApi["workspace.join"]>[0]["role"]) => call("workspace.join", { id, role }),
    leaveWorkspace: (id: string) => call("workspace.leave", { id }),

    listSessions: (workspaceId: string, includeArchived = false) => call("session.list", { workspaceId, includeArchived }),
    getSession: (workspaceId: string, sessionId: string) => call("session.get", { workspaceId, sessionId }),
    createSession: (workspaceId: string, title?: string, model?: string) => call("session.create", { workspaceId, title, model }),
    listMessages: (workspaceId: string, sessionId: string) => call("session.messages", { workspaceId, sessionId }),

    async prompt(workspaceId: string, sessionId: string, text: string, onEvent: (push: AgentPush) => void) {
      const off = transport.on(agentChannel(workspaceId, sessionId), (payload) => onEvent(payload as AgentPush));
      const { runId } = await call("session.prompt", { workspaceId, sessionId, text });
      return {
        runId,
        abort: () => call("session.abort", { runId }),
        off,
      };
    },

    announcePresence: (workspaceId: string, activeSessionId: string | null, status?: Parameters<CoworkIpcApi["presence.announce"]>[0]["status"]) =>
      call("presence.announce", { workspaceId, activeSessionId, status }),
    listPresence: (workspaceId: string) => call("presence.list", { workspaceId }),

    async openSync(workspaceId: string, onEvent: (event: CoworkSyncEvent) => void) {
      const off = transport.on(syncChannel(workspaceId), (payload) => onEvent(payload as CoworkSyncEvent));
      await call("sync.open", { workspaceId });
      return async () => {
        off();
        await call("sync.close", { workspaceId });
      };
    },
  };
}

export type CoworkClient = ReturnType<typeof createCoworkClient>;
