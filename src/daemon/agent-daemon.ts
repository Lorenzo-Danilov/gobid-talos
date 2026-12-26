import { errorText } from "../core/values.js";
import { connect, createServer, type Socket } from "node:net";
import { chmodSync, existsSync, unlinkSync } from "node:fs";
import { PassThrough } from "node:stream";

export interface OpenRequest {
  readonly type: "open";
  readonly version: string;
  readonly cwd: string;
  readonly sessionId?: string;
  readonly continueLast?: boolean;
  readonly model?: string;
  readonly yolo?: boolean;
  readonly env?: Readonly<Record<string, string>>;
}

export interface SessionIo {
  readonly input: NodeJS.ReadableStream;
  readonly write: (line: string) => void;
}

export interface OpenedSession {
  readonly sessionId: string;
  readonly cwd: string;
  readonly model: string;
  readonly close: () => void;
}

export type SessionOpener = (request: OpenRequest, io: SessionIo) => Promise<OpenedSession>;

export interface AgentDaemonOptions {
  readonly socketPath: string;
  readonly version: string;
  readonly open: SessionOpener;
  readonly idleMs?: number;
  readonly onIdle?: () => void;
  readonly platform?: NodeJS.Platform;
}

export interface AgentDaemon {
  readonly path: string;
  connections(): number;
  close(): Promise<void>;
}

export class DaemonRunningError extends Error {
  override readonly name = "DaemonRunningError";
}

const MAX_OPEN_LINE = 4 * 1024 * 1024;

export function parseOpenRequest(line: string): OpenRequest | null {
  let value: unknown;
  try { value = JSON.parse(line); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const cwd = record["cwd"], version = record["version"];
  if (record["type"] !== "open" || typeof cwd !== "string" || !cwd || typeof version !== "string") return null;
  const rawEnv = record["env"];
  const env = rawEnv && typeof rawEnv === "object" && !Array.isArray(rawEnv)
    ? Object.fromEntries(Object.entries(rawEnv as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    : undefined;
  return {
    type: "open",
    version,
    cwd,
    ...(typeof record["sessionId"] === "string" && record["sessionId"] ? { sessionId: record["sessionId"] } : {}),
    ...(record["continueLast"] === true ? { continueLast: true } : {}),
    ...(typeof record["model"] === "string" && record["model"] ? { model: record["model"] } : {}),
    ...(record["yolo"] === true ? { yolo: true } : {}),
    ...(env ? { env } : {}),
  };
}

function sendEvent(socket: Socket, event: Record<string, unknown>): void {
  if (!socket.destroyed) socket.write(JSON.stringify({ id: null, event }) + "\n");
}

function probe(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(path);
    const finish = (alive: boolean) => { socket.destroy(); resolve(alive); };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.setTimeout(500, () => finish(false));
  });
}

async function clearStaleSocket(path: string, platform: NodeJS.Platform): Promise<void> {
  if (platform === "win32" || !existsSync(path)) return;
  if (await probe(path)) throw new DaemonRunningError(`processo condiviso gia' attivo: ${path}`);
  unlinkSync(path);
}

export async function startAgentDaemon(options: AgentDaemonOptions): Promise<AgentDaemon> {
  const platform = options.platform ?? process.platform;
  await clearStaleSocket(options.socketPath, platform);
  const sockets = new Set<Socket>();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = undefined;
    if (sockets.size || !options.onIdle || !options.idleMs) return;
    idleTimer = setTimeout(options.onIdle, options.idleMs);
    idleTimer.unref?.();
  };
  const server = createServer((socket) => {
    sockets.add(socket);
    armIdle();
    socket.setEncoding("utf8");
    let buffered = "";
    let input: PassThrough | undefined;
    let session: OpenedSession | undefined;
    socket.on("data", (chunk: string) => {
      if (input) { input.write(chunk); return; }
      buffered += chunk;
      const newline = buffered.indexOf("\n");
      if (newline < 0) {
        if (buffered.length > MAX_OPEN_LINE) socket.destroy();
        return;
      }
      const request = parseOpenRequest(buffered.slice(0, newline));
      const rest = buffered.slice(newline + 1);
      buffered = "";
      if (!request) {
        sendEvent(socket, { type: "error", message: "primo messaggio open non valido", code: "DAEMON_BAD_OPEN" });
        socket.end();
        return;
      }
      if (request.version !== options.version) {
        sendEvent(socket, { type: "error", message: `versione diversa: client ${request.version}, processo ${options.version}`, code: "DAEMON_VERSION" });
        socket.end();
        return;
      }
      const stream = new PassThrough({ encoding: "utf8" });
      input = stream;
      if (rest) stream.write(rest);
      options.open(request, { input: stream, write: (line) => { if (!socket.destroyed) socket.write(line); } })
        .then((opened) => {
          session = opened;
          if (socket.destroyed) { opened.close(); return; }
          sendEvent(socket, { type: "opened", sessionId: opened.sessionId, cwd: opened.cwd, model: opened.model });
        })
        .catch((error: unknown) => {
          sendEvent(socket, { type: "error", message: errorText(error), code: "DAEMON_OPEN_FAILED" });
          socket.end();
        });
    });
    const release = () => {
      if (!sockets.delete(socket)) return;
      input?.end();
      session?.close();
      armIdle();
    };
    socket.on("close", release);
    socket.on("error", release);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.socketPath, () => { server.off("error", reject); resolve(); });
  });
  if (platform !== "win32") chmodSync(options.socketPath, 0o600);
  armIdle();
  return {
    path: options.socketPath,
    connections: () => sockets.size,
    close: () => new Promise<void>((resolve) => {
      if (idleTimer) clearTimeout(idleTimer);
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    }),
  };
}
