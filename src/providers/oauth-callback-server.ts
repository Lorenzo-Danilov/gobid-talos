import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";


export interface CallbackResult {
  readonly code?: string;
  readonly state?: string;
  readonly error?: string;
  readonly errorDescription?: string;
  readonly raw: Readonly<Record<string, string>>;
}

export interface StartCallbackServerOptions {
  readonly host?: string;
  readonly port?: number;
  readonly path?: string;
  readonly successHtml?: string;
  readonly errorHtml?: string;
  readonly expectedState?: string;
}

export interface WaitForCodeOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface CallbackServer {
  readonly redirectUri: string;
  readonly port: number;
  readonly host: string;
  readonly path: string;
  waitForCode(opts?: WaitForCodeOptions): Promise<CallbackResult>;
  close(): Promise<void>;
}

const DEFAULT_PATH = "/callback";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function page(title: string, message: string, ok: boolean): string {
  const accent = ok ? "#2e7d32" : "#c62828";
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
         display: flex; min-height: 100vh; margin: 0; align-items: center;
         justify-content: center; background: #f5f5f5; }
  .card { background: #fff; border-radius: 12px; padding: 2.5rem 3rem;
          box-shadow: 0 8px 30px rgba(0,0,0,.08); max-width: 26rem; text-align: center; }
  .badge { width: 3rem; height: 3rem; border-radius: 50%; margin: 0 auto 1rem;
           display: flex; align-items: center; justify-content: center;
           font-size: 1.6rem; color: #fff; background: ${accent}; }
  h1 { font-size: 1.25rem; margin: 0 0 .5rem; color: ${accent}; }
  p { color: #555; line-height: 1.5; margin: 0; }
  @media (prefers-color-scheme: dark) {
    body { background: #1b1b1b; }
    .card { background: #262626; }
    p { color: #bbb; }
  }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">${ok ? "&#10003;" : "&#33;"}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
}

const DEFAULT_SUCCESS_HTML = page(
  "Autorizzazione completata",
  "Puoi chiudere questa scheda e tornare al terminale.",
  true,
);

const DEFAULT_ERROR_HTML = page(
  "Autorizzazione non riuscita",
  "Qualcosa e' andato storto. Torna al terminale per i dettagli.",
  false,
);


function parseQuery(reqUrl: string, host: string, port: number): { path: string; params: Record<string, string> } {
  const url = new URL(reqUrl, `http://${host}:${port}`);
  const params: Record<string, string> = {};
  for (const [k, v] of url.searchParams) params[k] = v;
  return { path: url.pathname, params };
}

function toResult(params: Record<string, string>, expectedState?: string): CallbackResult {
  const code = params["code"]?.trim() || undefined;
  const state = params["state"];
  const error = params["error"]?.trim() || undefined;
  const errorDescription = params["error_description"]?.trim() || undefined;
  if (expectedState !== undefined && state !== expectedState) {
    return {
      error: "state_mismatch",
      errorDescription: "Il parametro state non combacia con quello atteso.",
      state,
      raw: params,
    };
  }
  return { code, state, error, errorDescription, raw: params };
}

export function startCallbackServer(opts: StartCallbackServerOptions = {}): Promise<CallbackServer> {
  const host = opts.host ?? "127.0.0.1";
  const port = opts.port ?? 0;
  const cbPath = opts.path ?? DEFAULT_PATH;
  const successHtml = opts.successHtml ?? DEFAULT_SUCCESS_HTML;
  const errorHtml = opts.errorHtml ?? DEFAULT_ERROR_HTML;

  let settled = false;
  let captured: CallbackResult | null = null;
  let onCapture: ((r: CallbackResult) => void) | null = null;

  const deliver = (r: CallbackResult): void => {
    captured = r;
    if (onCapture) {
      const cb = onCapture;
      onCapture = null;
      cb(r);
    }
  };

  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const addr = server.address() as AddressInfo | null;
    const actualPort = addr ? addr.port : port;
    const { path: reqPath, params } = parseQuery(req.url ?? "/", host, actualPort);

    if (reqPath === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (reqPath !== cbPath) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const result = toResult(params, opts.expectedState);
    const isOk = !result.error && !!result.code;
    res.writeHead(isOk ? 200 : 400, { "content-type": "text/html; charset=utf-8" });
    res.end(isOk ? successHtml : errorHtml);

    if (!settled && (result.code || result.error)) {
      settled = true;
      deliver(result);
    }
  };

  const server: Server = createServer(handler);

  return new Promise<CallbackServer>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      const addr = server.address() as AddressInfo;
      const actualPort = addr.port;
      const redirectUri = `http://${host}:${actualPort}${cbPath}`;

      const close = (): Promise<void> =>
        new Promise((res) => {
          if (!server.listening) {
            res();
            return;
          }
          server.close(() => res());
          server.closeAllConnections?.();
        });

      const waitForCode = (waitOpts: WaitForCodeOptions = {}): Promise<CallbackResult> => {
        if (captured) {
          const c = captured;
          return close().then(() => c);
        }
        return new Promise<CallbackResult>((resolveWait, rejectWait) => {
          let timer: ReturnType<typeof setTimeout> | null = null;
          const cleanup = (): Promise<void> => {
            if (timer) clearTimeout(timer);
            if (waitOpts.signal) waitOpts.signal.removeEventListener("abort", onAbort);
            return close();
          };
          const onAbort = (): void => {
            onCapture = null;
            void cleanup().then(() => rejectWait(new Error("callback annullato")));
          };
          if (waitOpts.signal) {
            if (waitOpts.signal.aborted) {
              onAbort();
              return;
            }
            waitOpts.signal.addEventListener("abort", onAbort, { once: true });
          }
          if (waitOpts.timeoutMs && waitOpts.timeoutMs > 0) {
            timer = setTimeout(() => {
              onCapture = null;
              void cleanup().then(() =>
                rejectWait(new Error(`timeout in attesa del callback OAuth (${waitOpts.timeoutMs}ms)`)),
              );
            }, waitOpts.timeoutMs);
            timer.unref?.();
          }
          onCapture = (r) => {
            void cleanup().then(() => resolveWait(r));
          };
        });
      };

      resolve({ redirectUri, port: actualPort, host, path: cbPath, waitForCode, close });
    });
  });
}
