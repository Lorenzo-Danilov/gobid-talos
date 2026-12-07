import type { AgentEvent } from "../core/types.js";


export interface User {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly passwordHash: string;
  readonly createdAt: number;
}

export interface PublicUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly createdAt: number;
}

export function toPublicUser(u: User): PublicUser {
  return { id: u.id, email: u.email, displayName: u.displayName, createdAt: u.createdAt };
}


export interface Conversation {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly model: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ConversationMessage {
  readonly role: "user" | "assistant" | "tool";
  readonly text: string;
  readonly toolCalls?: ReadonlyArray<{ id: string; name: string; input: unknown }>;
  readonly toolResults?: ReadonlyArray<{ callId: string; output: string; isError: boolean }>;
  readonly ts: number;
}


export type AssetKind = "image" | "file" | "snippet";

export interface Asset {
  readonly id: string;
  readonly visionId: string;
  readonly userId: string;
  readonly kind: AssetKind;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly snippet?: string;
  readonly description?: string;
  readonly createdAt: number;
}

export interface PublicAsset {
  readonly id: string;
  readonly visionId: string;
  readonly kind: AssetKind;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly snippet?: string;
  readonly description?: string;
  readonly createdAt: number;
}

export function toPublicAsset(a: Asset): PublicAsset {
  return {
    id: a.id,
    visionId: a.visionId,
    kind: a.kind,
    name: a.name,
    mime: a.mime,
    size: a.size,
    ...(a.snippet !== undefined ? { snippet: a.snippet } : {}),
    ...(a.description !== undefined ? { description: a.description } : {}),
    createdAt: a.createdAt,
  };
}


export interface AuthTokenPayload {
  readonly sub: string;
  readonly email: string;
  readonly iat: number;
  readonly exp: number;
}

export interface AuthResult {
  readonly token: string;
  readonly user: PublicUser;
  readonly expiresAt: number;
}


export type WsClientMessage =
  | { readonly type: "prompt"; readonly text: string }
  | { readonly type: "abort" }
  | { readonly type: "ping" };

export type WsServerMessage =
  | { readonly type: "ready"; readonly conversationId: string }
  | { readonly type: "agent"; readonly event: AgentEvent }
  | { readonly type: "pong" }
  | { readonly type: "error"; readonly message: string };


export interface ApiError {
  readonly error: string;
  readonly code?: string;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}
