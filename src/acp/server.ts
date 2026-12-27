import { errorText } from "../core/values.js";
import * as readline from "node:readline";
import { TALOS_VERSION } from "../core/version.js";
import { AcpAuthRequiredError, AcpPromptError, AcpQuotaError, AcpTalosSession, type AcpClientChannel, type AcpPermissionAnswer, type AcpTalosOpener } from "./session.js";
import { AcpClientError, AcpEditor, editorCapabilities, type AcpClientCall, type AcpEditorCapabilities } from "./editor.js";
import { ACP_PROTOCOL_VERSION, mcpConnections, promptAttachments, promptImages, promptText, requestedAutomationFlow, sessionModes, type AcpContentBlock, type AcpStopReason } from "./translate.js";
import { AcpV2Translator, isV2Request, supportsFormElicitation, v1AuthMethods, v1Update, wantsPromptSuggestions, v2AuthMethods, v2ConfigOptions, v2PermissionParams, type AcpAuthMethod } from "./v2.js";

export interface AcpIo {
  readonly input: NodeJS.ReadableStream;
  readonly write: (line: string) => void;
}

export interface AcpServerOptions {
  readonly io: AcpIo;
  readonly open: AcpTalosOpener;
  readonly list?: (cwd: string) => Promise<readonly { readonly sessionId: string; readonly cwd: string; readonly title?: string; readonly updatedAt?: string }[]>;
  readonly fork?: (cwd: string, sessionId: string) => Promise<string>;
  readonly remove?: (cwd: string, sessionId: string) => Promise<void>;
  readonly authMethods?: readonly AcpAuthMethod[];
  readonly onClose?: () => void;
}

type JsonRpcId = string | number;
type Params = Readonly<Record<string, unknown>> | undefined;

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
  authRequired: -32000,
  quotaExhausted: -32003,
});

export const ACP_CLOSE_WAIT_MS = 8000;

class AcpRequestError extends Error {
  constructor(readonly code: number, message: string, readonly data?: Readonly<Record<string, unknown>>) {
    super(message);
  }
}

export interface AcpServer {
  readonly sessions: () => number;
  readonly close: () => void;
}

interface SessionEntry {
  readonly session: AcpTalosSession;
  readonly translator: AcpV2Translator;
  running: Promise<unknown> | null;
  turns: number;
}

export function startAcpServer(options: AcpServerOptions): AcpServer {
  const sessions = new Map<string, SessionEntry>();
  const outgoing = new Map<JsonRpcId, (message: JsonRpcMessage) => void>();
  const authMethods = options.authMethods ?? [];
  const knownCwds = new Map<string, string>();
  let outgoingCounter = 0;
  let closed = false;
  let v2 = false;
  let suggestions = false;
  let forms = false;
  let editing: AcpEditorCapabilities = editorCapabilities(undefined);

  const send = (message: Readonly<Record<string, unknown>>): void => {
    options.io.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  };

  const notify = (sessionId: string, update: Readonly<Record<string, unknown>>, replay = false): void => {
    send({ method: "session/update", params: { sessionId, update, ...(replay && v2 ? { _meta: { isReplay: true } } : {}) } });
  };

  const translators = new Map<string, AcpV2Translator>();
  const translatorFor = (sessionId: string): AcpV2Translator => {
    let translator = translators.get(sessionId);
    if (!translator) {
      translator = new AcpV2Translator(`talos-${translators.size + 1}`);
      translators.set(sessionId, translator);
    }
    return translator;
  };

  const callClient: AcpClientCall = (method, params, { timeoutMs, signal } = {}) => {
    if (closed) return Promise.reject(new AcpClientError(undefined, "connessione chiusa"));
    if (signal?.aborted) return Promise.reject(new AcpClientError(undefined, "richiesta interrotta"));
    outgoingCounter += 1;
    const id = outgoingCounter;
    return new Promise((resolve, reject) => {
      const giveUp = (reason: string): void => {
        outgoing.delete(id);
        settled();
        reject(new AcpClientError(undefined, reason));
      };
      const aborted = (): void => giveUp("richiesta interrotta");
      const timer = timeoutMs ? setTimeout(() => giveUp("il client non ha risposto in tempo"), timeoutMs) : undefined;
      const settled = (): void => { clearTimeout(timer); signal?.removeEventListener("abort", aborted); };
      signal?.addEventListener("abort", aborted, { once: true });
      outgoing.set(id, (message) => {
        settled();
        if (message.error) reject(new AcpClientError(message.error.code, message.error.message ?? "errore del client"));
        else resolve(message.result);
      });
      send({ id, method, params });
    });
  };

  const client: AcpClientChannel = {
    update: (sessionId, update, replay = false) => {
      if (!v2) {
        const legacy = v1Update(update);
        if (legacy) notify(sessionId, legacy, replay);
        return;
      }
      const translated = translatorFor(sessionId).translate(update, replay);
      if (translated) notify(sessionId, translated, replay);
    },
    requestPermission: async (sessionId, toolCall, permissionOptions) => {
      const params = v2 ? v2PermissionParams(sessionId, toolCall, permissionOptions) : { sessionId, toolCall, options: permissionOptions };
      const result = await callClient("session/request_permission", params) as { outcome?: { outcome?: string; optionId?: string } } | undefined;
      const outcome = result?.outcome;
      if (outcome?.outcome !== "selected") return "cancelled";
      const chosen = permissionOptions.find((option) => option.optionId === outcome.optionId);
      return chosen ? chosen.optionId as AcpPermissionAnswer : "cancelled";
    },
    canElicit: () => forms,
    openEditor: (session) => editing.read || editing.write || editing.terminal ? new AcpEditor(callClient, editing, session) : undefined,
    elicit: async (sessionId, form, toolCallId) => {
      const result = await callClient("elicitation/create", {
        sessionId,
        ...(toolCallId ? { toolCallId } : {}),
        mode: "form",
        message: form.message,
        requestedSchema: form.requestedSchema,
      }) as { action?: unknown; content?: unknown } | undefined;
      return {
        action: typeof result?.action === "string" ? result.action : "cancel",
        ...(result?.content && typeof result.content === "object" ? { content: result.content as Record<string, unknown> } : {}),
      };
    },
  };

  const entryOf = (params: Params): SessionEntry => {
    const id = params?.["sessionId"];
    const entry = typeof id === "string" ? sessions.get(id) : undefined;
    if (!entry) throw new AcpRequestError(ACP_ERRORS.invalidParams, `sessione sconosciuta: ${String(id)}`);
    return entry;
  };

  const configOptionsOf = (session: AcpTalosSession): readonly unknown[] =>
    v2 ? v2ConfigOptions(session.configOptions()) : session.configOptions();

  const openSession = async (params: Params, sessionId?: string): Promise<SessionEntry> => {
    const cwd = params?.["cwd"];
    if (typeof cwd !== "string" || !cwd.trim()) throw new AcpRequestError(ACP_ERRORS.invalidParams, "cwd mancante");
    const extra = Array.isArray(params?.["additionalDirectories"]) ? (params["additionalDirectories"] as unknown[]).filter((dir): dir is string => typeof dir === "string" && dir.trim().length > 0) : [];
    const automationFlow = requestedAutomationFlow(params?.["_meta"]);
    if (automationFlow !== undefined && (typeof automationFlow !== "string" || !automationFlow.trim())) throw new AcpRequestError(ACP_ERRORS.invalidParams, "flusso di automazione non valido");
    const session = new AcpTalosSession(client, suggestions);
    try {
      await session.open(options.open, {
        cwd,
        ...(sessionId ? { sessionId } : {}),
        mcpServers: mcpConnections(params?.["mcpServers"]),
        ...(extra.length ? { additionalDirectories: extra } : {}),
        ...(automationFlow === undefined ? {} : { automationFlow }),
      });
    } catch (err) {
      session.close();
      throw new AcpRequestError(err instanceof AcpAuthRequiredError ? ACP_ERRORS.authRequired : ACP_ERRORS.internal, (err as Error).message);
    }
    sessions.get(session.id)?.session.close();
    knownCwds.set(session.id, cwd);
    const entry: SessionEntry = { session, translator: translatorFor(session.id), running: null, turns: 0 };
    sessions.set(session.id, entry);
    return entry;
  };

  const sessionState = async (session: AcpTalosSession): Promise<Record<string, unknown>> => {
    const models = await session.models();
    if (v2) return { configOptions: configOptionsOf(session) };
    return {
      modes: { currentModeId: session.mode, availableModes: sessionModes() },
      ...(models ? { models } : {}),
      configOptions: configOptionsOf(session),
    };
  };

  const afterOpen = (session: AcpTalosSession): void => {
    setTimeout(() => { void session.announceCommands(); }, 0);
  };

  const newSession = async (params: Params): Promise<unknown> => {
    const { session } = await openSession(params);
    const state = await sessionState(session);
    afterOpen(session);
    return { sessionId: session.id, ...state };
  };

  const reopenSession = async (params: Params, replay: boolean): Promise<unknown> => {
    const sessionId = params?.["sessionId"];
    if (typeof sessionId !== "string" || !sessionId.trim()) throw new AcpRequestError(ACP_ERRORS.invalidParams, "sessionId mancante");
    const { session } = await openSession(params, sessionId);
    if (replay) await session.replay().catch(() => {});
    const state = await sessionState(session);
    afterOpen(session);
    return state;
  };

  const runPrompt = async (entry: SessionEntry, params: Params): Promise<unknown> => {
    const { session } = entry;
    const blocks = Array.isArray(params?.["prompt"]) ? params["prompt"] as AcpContentBlock[] : [];
    entry.turns += 1;
    if (v2) {
      entry.translator.newTurn();
      notify(session.id, { sessionUpdate: "user_message", messageId: `${session.id}-u${entry.turns}`, content: blocks });
      notify(session.id, { sessionUpdate: "state_update", state: "running" });
    }
    const turn = session.prompt(promptText(blocks), promptImages(blocks), promptAttachments(blocks));
    entry.running = turn.catch(() => {});
    let stopReason: AcpStopReason;
    const touched = (): void => notify(session.id, { sessionUpdate: "session_info_update", updatedAt: new Date().toISOString() });
    try {
      stopReason = await turn;
      touched();
    } catch (err) {
      const message = errorText(err);
      const code = err instanceof AcpQuotaError ? ACP_ERRORS.quotaExhausted : ACP_ERRORS.internal;
      const data = err instanceof AcpQuotaError ? err.data : undefined;
      touched();
      if (v2) {
        notify(session.id, { sessionUpdate: "state_update", state: "idle", stopReason: "error", error: { code, message, ...(data ? { data } : {}) } });
        return {};
      }
      if (err instanceof AcpPromptError) throw new AcpRequestError(code, message, data);
      throw err;
    } finally {
      entry.running = null;
    }
    if (v2) {
      const usage = session.turnUsage();
      notify(session.id, { sessionUpdate: "state_update", state: "idle", stopReason, ...(usage ? { usage } : {}) });
      return {};
    }
    return { stopReason };
  };

  const stopEntry = async (entry: SessionEntry): Promise<void> => {
    if (entry.running) {
      entry.session.cancel();
      await Promise.race([entry.running, new Promise((resolve) => setTimeout(resolve, ACP_CLOSE_WAIT_MS).unref?.())]);
    }
    entry.session.close();
    sessions.delete(entry.session.id);
  };

  const closeSession = async (params: Params): Promise<unknown> => {
    const id = params?.["sessionId"];
    const entry = typeof id === "string" ? sessions.get(id) : undefined;
    if (entry) await stopEntry(entry);
    return {};
  };

  const sessionIdOf = (params: Params): string => {
    const id = params?.["sessionId"];
    if (typeof id !== "string" || !id.trim()) throw new AcpRequestError(ACP_ERRORS.invalidParams, "sessionId mancante");
    return id;
  };

  const cwdFor = (sessionId: string, params: Params): string => {
    const cwd = knownCwds.get(sessionId) ?? params?.["cwd"];
    if (typeof cwd !== "string" || !cwd.trim()) throw new AcpRequestError(ACP_ERRORS.invalidParams, `cartella della sessione sconosciuta: ${sessionId}`);
    return cwd;
  };

  const deleteSession = async (params: Params): Promise<unknown> => {
    if (!options.remove) throw new AcpRequestError(ACP_ERRORS.methodNotFound, "eliminazione sessioni non disponibile");
    const sessionId = sessionIdOf(params);
    const cwd = cwdFor(sessionId, params);
    const entry = sessions.get(sessionId);
    if (entry) await stopEntry(entry);
    await options.remove(cwd, sessionId).catch((err: Error) => { throw new AcpRequestError(ACP_ERRORS.invalidParams, err.message); });
    knownCwds.delete(sessionId);
    return {};
  };

  const forkSession = async (params: Params): Promise<unknown> => {
    if (!options.fork) throw new AcpRequestError(ACP_ERRORS.methodNotFound, "fork delle sessioni non disponibile");
    const sourceId = sessionIdOf(params);
    const forkedId = await options.fork(cwdFor(sourceId, params), sourceId)
      .catch((err: Error) => { throw new AcpRequestError(ACP_ERRORS.invalidParams, err.message); });
    const { session } = await openSession(params, forkedId);
    const state = await sessionState(session);
    afterOpen(session);
    return { sessionId: session.id, ...state };
  };

  const initialize = async (params: Params): Promise<unknown> => {
    v2 = isV2Request(params);
    suggestions = wantsPromptSuggestions(params);
    forms = supportsFormElicitation(params);
    editing = editorCapabilities(v2 ? undefined : params);
    if (v2) {
      return {
        protocolVersion: 2,
        info: { name: "gobidgroup-talos", title: "GobidGroup Talos", version: TALOS_VERSION },
        capabilities: {
          session: {
            prompt: { image: {}, audio: {}, embeddedContext: {} },
            mcp: { stdio: {}, http: {} },
            ...(options.remove ? { delete: {} } : {}),
            ...(options.fork ? { fork: {} } : {}),
            additionalDirectories: {},
          },
        },
        authMethods: v2AuthMethods(authMethods),
      };
    }
    return {
      protocolVersion: ACP_PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true, audio: true, embeddedContext: true },
        mcpCapabilities: { http: true, sse: true },
        sessionCapabilities: { ...(options.list ? { list: {} } : {}), ...(options.fork ? { fork: {} } : {}), close: {}, resume: {}, additionalDirectories: {} },
      },
      agentInfo: { name: "gobidgroup-talos", title: "GobidGroup Talos", version: TALOS_VERSION },
      authMethods: v1AuthMethods(authMethods),
    };
  };

  const authenticate = async (params: Params): Promise<unknown> => {
    const methodId = params?.["methodId"];
    if (authMethods.length && !authMethods.some((method) => method.id === methodId)) {
      throw new AcpRequestError(ACP_ERRORS.invalidParams, `metodo di autenticazione sconosciuto: ${String(methodId)}`);
    }
    return {};
  };

  const handlers: Readonly<Record<string, (params: Params) => Promise<unknown>>> = {
    initialize,
    authenticate,
    "auth/login": authenticate,
    logout: async () => ({}),
    "auth/logout": async () => ({}),
    "session/new": newSession,
    "session/load": (params) => reopenSession(params, true),
    "session/resume": (params) => reopenSession(params, v2 && (params?.["replayFrom"] as { type?: unknown } | undefined)?.type === "start"),
    "session/list": async (params) => {
      if (!options.list) throw new AcpRequestError(ACP_ERRORS.methodNotFound, "elenco sessioni non disponibile");
      const requested = params?.["cwd"];
      if (requested !== undefined && requested !== null && (typeof requested !== "string" || !requested.trim())) throw new AcpRequestError(ACP_ERRORS.invalidParams, "cwd non valido");
      const listed = await options.list(typeof requested === "string" ? requested : process.cwd());
      for (const item of listed) knownCwds.set(item.sessionId, item.cwd);
      return { sessions: listed };
    },
    "session/close": closeSession,
    "session/delete": deleteSession,
    "session/fork": forkSession,
    "session/prompt": async (params) => runPrompt(entryOf(params), params),
    "session/set_mode": async (params) => {
      await entryOf(params).session.setMode(params?.["modeId"]).catch((err: Error) => { throw new AcpRequestError(ACP_ERRORS.invalidParams, err.message); });
      return {};
    },
    "session/set_config_option": async (params) => {
      const { session } = entryOf(params);
      await session.setConfigOption(params?.["configId"], params?.["value"])
        .catch((err: Error) => { throw new AcpRequestError(ACP_ERRORS.invalidParams, err.message); });
      return { configOptions: configOptionsOf(session) };
    },
    "session/set_model": async (params) => {
      await entryOf(params).session.setModel(params?.["modelId"]).catch((err: Error) => { throw new AcpRequestError(ACP_ERRORS.invalidParams, err.message); });
      return {};
    },
  };

  const notifications: Readonly<Record<string, (params: Params) => void>> = {
    "session/cancel": (params) => {
      const id = params?.["sessionId"];
      if (typeof id === "string") sessions.get(id)?.session.cancel();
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
        const data = err instanceof AcpRequestError ? err.data : undefined;
        send({ id, error: { code, message: errorText(err), ...(data ? { data } : {}) } });
      },
    );
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    for (const entry of sessions.values()) entry.session.close();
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
