import {
  startOAuthFlow,
  type ExchangeResult,
  type PkceChallenge,
} from "./openrouter-auth.js";


export interface OrchestratorCallbackResult {
  readonly code?: string;
  readonly state?: string;
  readonly error?: string;
  readonly errorDescription?: string;
  readonly raw?: unknown;
}

export interface OrchestratorCallbackServer {
  readonly redirectUri: string;
  readonly port: number;
  readonly host: string;
  readonly path: string;
  waitForCode(opts?: { readonly timeoutMs?: number; readonly signal?: AbortSignal }): Promise<OrchestratorCallbackResult>;
  close(): Promise<void> | void;
}

export type StartCallbackServer = (opts?: {
  readonly host?: string;
  readonly port?: number;
  readonly path?: string;
  readonly expectedState?: string;
}) => Promise<OrchestratorCallbackServer>;

export type OpenBrowser = (url: string) => Promise<{ readonly opened: boolean; readonly error?: string }>;

export type BuildAuthUrl = (redirectUri: string, challenge: PkceChallenge) => string;


export type OrchestratorPhase =
  | "server_started"
  | "url_built"
  | "browser_opened"
  | "browser_failed"
  | "awaiting_code"
  | "code_received"
  | "server_closed"
  | "exchanging"
  | "done"
  | "error";

export interface OrchestratorEvent {
  readonly phase: OrchestratorPhase;
  readonly detail?: string;
}

export interface OrchestrateOptions {
  readonly startServer: StartCallbackServer;
  readonly buildAuthUrl: BuildAuthUrl;
  readonly openBrowser?: OpenBrowser;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly host?: string;
  readonly port?: number;
  readonly path?: string;
  readonly fetchImpl?: typeof fetch;
  readonly rand?: (n: number) => Buffer;
  readonly persist?: boolean;
  readonly onEvent?: (ev: OrchestratorEvent) => void;
}

export interface OrchestrateResult {
  readonly ok: boolean;
  readonly apiKey?: string;
  readonly errorKind?: "browser" | "timeout" | "aborted" | "callback" | "exchange" | "server" | "unknown";
  readonly error?: string;
  readonly authUrl?: string;
  readonly browserOpened?: boolean;
}

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

function emit(opts: OrchestrateOptions, phase: OrchestratorPhase, detail?: string): void {
  try {
    opts.onEvent?.({ phase, detail });
  } catch {
  }
}


export async function orchestrateOAuth(
  env: NodeJS.ProcessEnv,
  opts: OrchestrateOptions,
): Promise<OrchestrateResult> {
  if (opts.signal?.aborted) {
    return { ok: false, errorKind: "aborted", error: "operazione annullata" };
  }

  let server: OrchestratorCallbackServer | null = null;
  let authUrl: string | undefined;
  let browserOpened = false;

  try {
    try {
      server = await opts.startServer({
        host: opts.host,
        port: opts.port,
        path: opts.path,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      emit(opts, "error", msg);
      return { ok: false, errorKind: "server", error: `avvio server callback fallito: ${msg}` };
    }
    emit(opts, "server_started", server.redirectUri);

    const flow = startOAuthFlow(env, server.redirectUri, {
      rand: opts.rand,
      persist: opts.persist,
    });
    authUrl = opts.buildAuthUrl(server.redirectUri, flow.challenge);
    emit(opts, "url_built", authUrl);

    if (opts.openBrowser) {
      try {
        const res = await opts.openBrowser(authUrl);
        browserOpened = res.opened;
        if (res.opened) emit(opts, "browser_opened", authUrl);
        else emit(opts, "browser_failed", res.error ?? "browser non aperto");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        emit(opts, "browser_failed", msg);
      }
    } else {
      emit(opts, "browser_failed", "nessun opener: apertura manuale");
    }

    emit(opts, "awaiting_code");
    let cb: OrchestratorCallbackResult;
    try {
      cb = await server.waitForCode({
        timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        signal: opts.signal,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const aborted = opts.signal?.aborted || /abort/i.test(msg);
      const kind = aborted ? "aborted" : /timeout|timed out|scadut/i.test(msg) ? "timeout" : "callback";
      emit(opts, "error", msg);
      return { ok: false, errorKind: kind, error: msg, authUrl, browserOpened };
    }

    if (cb.error) {
      const detail = cb.errorDescription ? `${cb.error}: ${cb.errorDescription}` : cb.error;
      emit(opts, "error", detail);
      return { ok: false, errorKind: "callback", error: detail, authUrl, browserOpened };
    }
    const code = (cb.code ?? "").trim();
    if (!code) {
      emit(opts, "error", "callback senza code");
      return { ok: false, errorKind: "callback", error: "callback senza code", authUrl, browserOpened };
    }
    emit(opts, "code_received");

    await safeClose(server);
    server = null;
    emit(opts, "server_closed");

    emit(opts, "exchanging");
    const exchange: ExchangeResult = await flow.complete(code, {
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
    });
    if (!exchange.ok || !exchange.apiKey) {
      const msg = exchange.error ?? "scambio token fallito";
      emit(opts, "error", msg);
      return { ok: false, errorKind: "exchange", error: msg, authUrl, browserOpened };
    }

    emit(opts, "done");
    return { ok: true, apiKey: exchange.apiKey, authUrl, browserOpened };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit(opts, "error", msg);
    return { ok: false, errorKind: "unknown", error: msg, authUrl, browserOpened };
  } finally {
    if (server) {
      await safeClose(server);
      emit(opts, "server_closed");
    }
  }
}

async function safeClose(server: OrchestratorCallbackServer): Promise<void> {
  try {
    await server.close();
  } catch {
  }
}
