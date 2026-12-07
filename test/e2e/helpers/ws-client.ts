export type WsClientMessage =
  | { type: "prompt"; text: string }
  | { type: "abort" }
  | { type: "ping" };

export type WsServerMessage =
  | { type: "ready"; conversationId: string }
  | { type: "agent"; event: AgentEventLike }
  | { type: "pong" }
  | { type: "error"; message: string };

export interface AgentEventLike {
  type:
    | "turn_start"
    | "text"
    | "tool_call"
    | "tool_result"
    | "turn_end"
    | "compacted"
    | "done"
    | "error";
  [k: string]: unknown;
}

export interface WsSession {
  send: (msg: WsClientMessage) => void;
  next: (predicate?: (m: WsServerMessage) => boolean, timeoutMs?: number) => Promise<WsServerMessage>;
  collectUntil: (
    isEnd: (m: WsServerMessage) => boolean,
    timeoutMs?: number
  ) => Promise<WsServerMessage[]>;
  close: () => void;
  ready: Promise<{ conversationId: string }>;
}

export function buildWsUrl(
  base: string,
  token: string,
  conversationId: string,
  style: "query" | "path" = (process.env.E2E_WS_STYLE as "query" | "path") || "query"
): string {
  const tok = encodeURIComponent(token);
  const cid = encodeURIComponent(conversationId);
  if (style === "path") {
    const origin = base.replace(/\/ws$/, "");
    return `${origin}/conversations/${cid}/ws?token=${tok}`;
  }
  return `${base}?token=${tok}&conversation=${cid}`;
}

export function connectWs(
  wsUrl: string,
  token: string,
  conversationId: string,
  style?: "query" | "path"
): WsSession {
  const url = buildWsUrl(wsUrl, token, conversationId, style);
  const ws = new WebSocket(url);
  const queue: WsServerMessage[] = [];
  const waiters: Array<{
    predicate: (m: WsServerMessage) => boolean;
    resolve: (m: WsServerMessage) => void;
  }> = [];

  let readyResolve!: (v: { conversationId: string }) => void;
  let readyReject!: (e: unknown) => void;
  const ready = new Promise<{ conversationId: string }>((res, rej) => {
    readyResolve = res;
    readyReject = rej;
  });

  ws.addEventListener("message", (ev: MessageEvent) => {
    let msg: WsServerMessage;
    try {
      msg = JSON.parse(String((ev as MessageEvent).data));
    } catch {
      return;
    }
    if (msg.type === "ready") readyResolve({ conversationId: msg.conversationId });
    const idx = waiters.findIndex((w) => w.predicate(msg));
    if (idx >= 0) {
      const [w] = waiters.splice(idx, 1);
      w.resolve(msg);
    } else {
      queue.push(msg);
    }
  });

  ws.addEventListener("error", (e) => readyReject(e));
  ws.addEventListener("close", () => {
    readyReject(new Error("ws chiuso prima di ready"));
  });

  const next = (predicate: (m: WsServerMessage) => boolean = () => true, timeoutMs = 10000) =>
    new Promise<WsServerMessage>((resolve, reject) => {
      const idx = queue.findIndex(predicate);
      if (idx >= 0) {
        const [m] = queue.splice(idx, 1);
        resolve(m);
        return;
      }
      const t = setTimeout(() => reject(new Error("timeout next() ws")), timeoutMs);
      waiters.push({
        predicate,
        resolve: (m) => {
          clearTimeout(t);
          resolve(m);
        },
      });
    });

  const collectUntil = async (isEnd: (m: WsServerMessage) => boolean, timeoutMs = 30000) => {
    const out: WsServerMessage[] = [];
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error("timeout collectUntil() ws");
      const m = await next(() => true, remaining);
      out.push(m);
      if (isEnd(m)) return out;
    }
  };

  const send = (msg: WsClientMessage) => ws.send(JSON.stringify(msg));
  const close = () => ws.close();

  return { send, next, collectUntil, close, ready };
}
