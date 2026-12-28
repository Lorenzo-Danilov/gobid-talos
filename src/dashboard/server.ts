import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { AddressInfo } from "node:net";
import { readJsonBody, sendJson } from "../backend/http.js";
import { HttpError } from "../backend/types.js";
import { sourceId, type Sources } from "../client/sources.js";
import { accessCookie, cookieKey, sameKey } from "./access.js";
import type { Assets } from "./assets.js";
import { refusal } from "./guard.js";
import { summaryOf, type Summary } from "./summary.js";
import { DashboardError, upstream, type Upstream } from "./upstream.js";

export interface DashboardSettings { readonly sources: Sources; readonly assets: Assets; readonly key: string; readonly readOnly: boolean }
export interface DashboardServer { readonly server: Server; listen(port: number, tries?: number): Promise<number>; close(): Promise<void> }
interface Place { readonly id: string; readonly name: string; readonly upstream: Upstream; readonly summary: (fresh: boolean) => Promise<Summary> }

const HEADERS = {
  "Content-Security-Policy": ["default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'"].join("; "),
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
} as const;
const STREAM_FIELDS = ["project", "chat", "after"];

export function createDashboard({ sources, assets, key, readOnly }: DashboardSettings): DashboardServer {
  const places = sources.names.map((name): Place => {
    const target = upstream(() => sources.open(name), readOnly);
    return { id: sourceId(name), name, upstream: target, summary: summaryOf(target.call, readOnly) };
  });

  const placeOf = (id: string | null): Place => {
    const place = id === null ? places[0] : places.find(item => item.id === id);
    if (!place) throw new DashboardError("questa fonte non è nell'elenco", "unknown_source", 404);
    return place;
  };

  const page = (res: ServerResponse, path: string, head: boolean): void => {
    const found = assets.find(path), shown = found ?? assets.find("/404");
    res.writeHead(found ? 200 : 404, { "Content-Type": shown?.type ?? "text/plain; charset=utf-8", "Cache-Control": found?.fixed ? "public, max-age=31536000, immutable" : "no-cache", "Content-Length": shown?.body.length ?? 0 });
    res.end(head ? undefined : shown?.body);
  };

  const stream = async (req: IncomingMessage, res: ServerResponse, place: Place, asked: URLSearchParams): Promise<void> => {
    const query = new URLSearchParams([...asked].filter(([name, value]) => value && STREAM_FIELDS.includes(name))), last = req.headers["last-event-id"], gone = new AbortController();
    res.once("close", () => gone.abort());
    await relay(res, await place.upstream.reach("/memory/stream?" + query, { signal: gone.signal, headers: typeof last === "string" ? { "Last-Event-ID": last } : {} }));
  };

  const talk = async (req: IncomingMessage, res: ServerResponse, place: Place, path: string): Promise<void> => {
    if (readOnly) throw new DashboardError("la dashboard è in sola lettura", "forbidden", 403);
    const body = await readJsonBody(req), gone = new AbortController();
    res.once("close", () => gone.abort());
    await relay(res, await place.upstream.reach(path, { method: "POST", signal: gone.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  };

  const relay = async (res: ServerResponse, answer: Response): Promise<void> => {
    res.writeHead(answer.status, { "Content-Type": answer.headers.get("content-type") ?? "text/plain", "Cache-Control": "no-store" });
    res.flushHeaders();
    if (answer.body) await pipeline(Readable.fromWeb(answer.body as Parameters<typeof Readable.fromWeb>[0]), res);
    else res.end();
  };

  const api = async (req: IncomingMessage, res: ServerResponse, { pathname, searchParams }: URL): Promise<void> => {
    if (!sameKey(cookieKey(req.headers.host ?? "", req.headers.cookie), key)) throw new DashboardError("Apri la dashboard dal terminale con talos dashboard: il comando apre la pagina già collegata", "forbidden", 401);
    if (pathname === "/api/sources" && req.method === "GET") return sendJson(res, 200, { sources: places.map(({ id, name }) => ({ id, name })), readOnly });
    const place = placeOf(searchParams.get("source"));
    if (pathname === "/api/summary" && req.method === "GET") return sendJson(res, 200, await place.summary(searchParams.has("fresh")));
    if (pathname === "/api/stream" && req.method === "GET") return stream(req, res, place, searchParams);
    if ((pathname === "/api/chat" || pathname === "/api/chat/answer") && req.method === "POST") return talk(req, res, place, pathname.slice(4));
    if (pathname !== "/api/talos" || req.method !== "POST") throw new DashboardError("indirizzo sconosciuto", "not_found", 404);
    const body = await readJsonBody<Readonly<Record<string, unknown>> | null>(req), operation = body?.["operation"];
    if (typeof operation !== "string") throw new DashboardError("manca operation", "invalid");
    sendJson(res, 200, { result: await place.upstream.call(operation, body!) });
  };

  const failed = (res: ServerResponse, error: unknown): void => {
    if (res.headersSent) { res.destroy(); return; }
    const known = error instanceof DashboardError || error instanceof HttpError;
    sendJson(res, known ? error.status : 500, { error: known ? error.message : "errore della dashboard", code: known ? error.code : "internal" });
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    const method = req.method ?? "GET", { headers } = req, host = headers.host ?? "", site = headers["sec-fetch-site"];
    if (!URL.canParse(req.url ?? "", "http://localhost")) throw new DashboardError("indirizzo non valido", "invalid");
    const address = new URL(req.url ?? "", "http://localhost"), path = address.pathname;
    const problem = refusal({ host, path, method, origin: headers.origin, site: typeof site === "string" ? site : undefined, type: headers["content-type"] });
    if (problem) throw new DashboardError(problem, "refused", 403);
    if (/^\/+api(?:\/|$)/i.test(path)) { res.setHeader("Cache-Control", "no-store"); return api(req, res, address); }
    if (sameKey(address.searchParams.get("key"), key)) { res.writeHead(303, { Location: "/", "Set-Cookie": accessCookie(host, key), "Cache-Control": "no-store" }); res.end(); return; }
    page(res, path, method === "HEAD");
  };

  const server = createServer((req, res) => { void handle(req, res).catch(error => failed(res, error)); });
  const attempt = (port: number): Promise<number> => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => { server.off("error", reject); resolve((server.address() as AddressInfo).port); });
  });
  return {
    server,
    listen: async (port, tries = 1) => {
      for (let offset = 0; ; offset++) {
        try { return await attempt(port + offset); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || offset + 1 >= tries) throw error; }
      }
    },
    close: () => new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
