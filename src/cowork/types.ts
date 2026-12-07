export interface CoworkMember {
  readonly id: string;
  readonly displayName: string;
  readonly userId?: string;
  readonly role: CoworkRole;
  readonly joinedAt: number;
}

export type CoworkRole = "owner" | "editor" | "viewer";

export interface CoworkPresence {
  readonly memberId: string;
  readonly displayName: string;
  readonly clientId: string;
  readonly activeSessionId: string | null;
  readonly status: PresenceStatus;
  readonly lastSeen: number;
}

export type PresenceStatus = "online" | "idle" | "offline";


export interface CoworkWorkspace {
  readonly id: string;
  readonly name: string;
  readonly root: string;
  readonly model: string;
  readonly members: readonly CoworkMember[];
  readonly createdBy: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly archived: boolean;
}

export interface CoworkWorkspacePatch {
  readonly name?: string;
  readonly model?: string;
  readonly archived?: boolean;
}


export interface CoworkSession {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly model: string;
  readonly createdBy: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly contributors: readonly string[];
  readonly archived: boolean;
}

export interface CoworkMessage {
  readonly role: "user" | "assistant" | "tool";
  readonly text: string;
  readonly authorId?: string;
  readonly toolCalls?: readonly unknown[];
  readonly toolResults?: readonly unknown[];
  readonly ts: number;
}


export type CoworkSyncType =
  | "workspace_created"
  | "workspace_updated"
  | "workspace_archived"
  | "member_joined"
  | "member_left"
  | "session_created"
  | "session_updated"
  | "session_archived"
  | "message_appended"
  | "agent_event"
  | "presence";

export interface CoworkSyncEvent<P = unknown> {
  readonly seq: number;
  readonly type: CoworkSyncType;
  readonly workspaceId: string;
  readonly origin: string;
  readonly ts: number;
  readonly payload: P;
}

export interface MessageAppendedPayload {
  readonly sessionId: string;
  readonly message: CoworkMessage;
}

export interface AgentEventPayload {
  readonly sessionId: string;
  readonly event: unknown;
}

export interface PresencePayload {
  readonly presence: CoworkPresence;
}

export type CoworkSyncListener = (event: CoworkSyncEvent) => void;


export class CoworkError extends Error {
  constructor(
    message: string,
    readonly code: CoworkErrorCode,
  ) {
    super(message);
    this.name = "CoworkError";
  }
}

export type CoworkErrorCode =
  | "workspace_not_found"
  | "session_not_found"
  | "member_not_found"
  | "permission_denied"
  | "lock_timeout"
  | "invalid_state";
