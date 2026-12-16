import * as readline from "node:readline";
import { TALOS_VERSION } from "../core/version.js";
import { AcpPromptError, AcpTalosSession, type AcpClientChannel, type AcpPermissionAnswer, type AcpTalosOpener } from "./session.js";
import { ACP_PROTOCOL_VERSION, promptText, sessionModes, type AcpContentBlock } from "./translate.js";

export interface AcpIo {
  readonly input: NodeJS.ReadableStream;
  readonly write: (line: string) => void;
}

export interface AcpServerOptions {
  readonly io: AcpIo;
  readonly open: AcpTalosOpener;
  readonly onClose?: () => void;
}

type JsonRpcId = string | number;

interface JsonRpcMessage {
  readonly jsonrpc?: string;
  readonly id?: JsonRpcId | null;
  readonly method?: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string };
}

export const ACP_ERRORS = Object.freeze({
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
});

class AcpRequestError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

export interface AcpServer {
  readonly sessions: () => number;
  readonly close: () => void;
}

export function startAcpServer(options: AcpServerOptions): AcpServer {
  const sessions = new Map<string, AcpTalosSession>();
  const outgoing = new Map<JsonRpcId, (message: JsonRpcMessage) => void>();
  let outgoingCounter = 0;
  let closed = false;

  const send = (message: Readonly<Record<string, unknown>>): void => {
    options.io.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  };

  const callClient = (method: string, params: Readonly<Record<string, unknown>>): Promise<unknown> => {
    outgoingCounter += 1;
    const id = outgoingCounter;
    return new Promise((resolve, reject) => {
      outgoing.set(id, (message) => {
        if (message.error) reject(new Error(message.error.message ?? "errore del client"));
        else resolve(message.result);
      });
      send({ id, method, params });
    });
  };

  const client: AcpClientChannel = {
    update: (sessionId, update) => send({ method: "session/update", params: { sessionId, update } }),
    requestPermission: async (sessionId, toolCall, permissionOptions) => {
      const result = await callClient("session/request_permission", { sessionId, toolCall, options: permissionOptions }) as { outcome?: { outcome?: string; optionId?: string } } | undefined;
      const outcome = result?.outcome;
      if (outcome?.outcome !== "selected") return "cancelled";
      const chosen = permissionOptions.find((option) => option.optionId === outcome.optionId);
      return chosen ? chosen.optionId as AcpPermissionAnswer : "cancelled";
    },
  };

  const sessionOf = (params: Readonly<Record<string, unknown>> | undefined): AcpTalosSession => {
    const id = params?.["sessionId"];
    const session = typeof id === "string" ? sessions.get(id) : undefined;
    if (!session) throw new AcpRequestError(ACP_ERRORS.invalidParams, `sessione sconosciuta: ${String(id)}`);
    return session;
  };

  const newSession = async (params: Readonly<Record<string, unknown>> | undefined): Promise<unknown> => {
    const cwd = params?.["cwd"];
    if (typeof cwd !== "string" || !cwd.trim()) throw new AcpRequestError(ACP_ERRORS.invalidParams, "cwd mancante");
    const session = new AcpTalosSession(client);
    try {
      await session.open(options.open, { cwd });
    } catch (err) {
      session.close();
      throw new AcpRequestError(ACP_ERRORS.internal, (err as Error).message);
    }
    sessions.set(session.id, session);
    const models = await session.models();
    setTimeout(() => { void session.announceCommands(); }, 0);
    return {
      sessionId: session.id,
      modes: { currentModeId: session.mode, availableModes: sessionModes() },
      ...(models ? { models } : {}),
    };
  };

  const handlers: Readonly<Record<string, (params: Readonly<Record<string, unknown>> | undefined) => Promise<unknown>>> = {
    initialize: async () => ({
      protocolVersion: ACP_PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: false,
        promptCapabilities: { image: false, audio: false, embeddedContext: true },
        mcpCapabilities: { http: false, sse: false },
      },
      agentInfo: { name: "gobidgroup-talos", title: "GobidGroup Talos", version: TALOS_VERSION },
      authMethods: [],
    }),
    authenticate: async () => ({}),
    "session/new": newSession,
    "session/prompt": async (params) => {
      const session = sessionOf(params);
      const blocks = Array.isArray(params?.["prompt"]) ? params["prompt"] as AcpContentBlock[] : [];
      try {
        return { stopReason: await session.prompt(promptText(blocks)) };
      } catch (err) {
        if (err instanceof AcpPromptError) throw new AcpRequestError(ACP_ERRORS.internal, err.message);
        throw err;
      }
    },
    "session/set_mode": async (params) => {
      await sessionOf(params).setMode(params?.["modeId"]).catch((err: Error) => { throw new AcpRequestError(ACP_ERRORS.invalidParams, err.message); });
      return {};
    },
    "session/set_model": async (params) => {
      await sessionOf(params).setModel(params?.["modelId"]).catch((err: Error) => { throw new AcpRequestError(ACP_ERRORS.invalidParams, err.message); });
      return {};
    },
  };

  const notifications: Readonly<Record<string, (params: Readonly<Record<string, unknown>> | undefined) => void>> = {
    "session/cancel": (params) => {
      const id = params?.["sessionId"];
      if (typeof id === "string") sessions.get(id)?.cancel();
    },
  };

  const handle = (message: JsonRpcMessage): void => {
    const hasId = message.id !== undefined && message.id !== null;
    if (!message.method) {
      if (hasId) outgoing.get(message.id!)?.(message);
      if (hasId) outgoing.delete(message.id!);
      return;
    }
    if (!hasId) {
      notifications[message.method]?.(message.params);
      return;
    }
    const id = message.id!;
    const handler = handlers[message.method];
    if (!handler) {
      send({ id, error: { code: ACP_ERRORS.methodNotFound, message: `metodo non supportato: ${message.method}` } });
      return;
    }
    handler(message.params).then(
      (result) => send({ id, result: result ?? null }),
      (err: unknown) => {
        const code = err instanceof AcpRequestError ? err.code : ACP_ERRORS.internal;
        send({ id, error: { code, message: err instanceof Error ? err.message : String(err) } });
      },
    );
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    for (const session of sessions.values()) session.close();
    sessions.clear();
    for (const settle of outgoing.values()) settle({ error: { message: "connessione chiusa" } });
    outgoing.clear();
    options.onClose?.();
  };

  const rl = readline.createInterface({ input: options.io.input });
  rl.on("line", (raw) => {
    if (!raw.trim()) return;
    let message: JsonRpcMessage;
    try {
      message = JSON.parse(raw) as JsonRpcMessage;
    } catch {
      send({ id: null, error: { code: ACP_ERRORS.parse, message: "json non valido" } });
      return;
    }
    if (!message || typeof message !== "object") {
      send({ id: null, error: { code: ACP_ERRORS.invalidRequest, message: "richiesta non valida" } });
      return;
    }
    handle(message);
  });
  rl.on("close", close);

  return { sessions: () => sessions.size, close };
}
