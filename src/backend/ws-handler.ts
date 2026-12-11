import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { acceptUpgrade, type WsConnection } from "./ws.js";
import { AuthService } from "./auth.js";
import type { ConversationStore } from "./conversations.js";
import type { EngineBridge } from "./engine.js";
import type { WsClientMessage, WsServerMessage } from "./types.js";

export interface WsDeps {
  readonly auth: AuthService;
  readonly conversations: ConversationStore;
  readonly engine: EngineBridge;
}

export function isChatUpgrade(req: IncomingMessage): boolean {
  try {
    const url = new URL(req.url ?? "", "http://localhost");
    return url.pathname === "/ws";
  } catch {
    return false;
  }
}

export function handleUpgrade(req: IncomingMessage, socket: Duplex, deps: WsDeps): void {
  const { auth, conversations, engine } = deps;

  const resolved = auth.resolve(AuthService.extractToken(req));
  if (!resolved) {
    socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    return;
  }

  const url = new URL(req.url ?? "", "http://localhost");
  const conversationId = url.searchParams.get("conversation") ?? "";
  let conv;
  try {
    conv = conversations.require(conversationId, resolved.user.id);
  } catch {
    socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
    return;
  }

  const ws = acceptUpgrade(req, socket);
  if (!ws) return;

  const send = (msg: WsServerMessage) => ws.send(JSON.stringify(msg));
  const clientId = randomUUID();
  void engine.attach(conv.id, conv.model, clientId).catch(() => {});
  ws.onClose(() => engine.detach(conv.id, clientId));
  send({ type: "ready", conversationId: conv.id });

  ws.onMessage(async (raw) => {
    let msg: WsClientMessage;
    try {
      msg = JSON.parse(raw) as WsClientMessage;
    } catch {
      send({ type: "error", message: "messaggio non valido" });
      return;
    }
    if (msg.type === "ping") { send({ type: "pong" }); return; }
    if (msg.type === "abort") { engine.abort(conv.id); return; }
    if (msg.type === "prompt") {
      if (!msg.text?.trim()) { send({ type: "error", message: "prompt vuoto" }); return; }
      if (engine.isBusy(conv.id)) { send({ type: "error", message: "giro gia' in corso" }); return; }
      await engine.prompt(conv.id, conv.model, msg.text, (event) => send({ type: "agent", event }));
      conversations.touch(conv.id);
      return;
    }
    send({ type: "error", message: "tipo messaggio sconosciuto" });
  });
}

export { type WsConnection };
