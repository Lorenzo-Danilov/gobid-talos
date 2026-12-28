import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { enterpriseOperations, runEnterpriseOperation } from "../enterprise/catalog.js";
import { ChatTurns } from "../enterprise/chat.js";
import { EnterpriseError, type EnterpriseErrorCode } from "../enterprise/errors.js";
import { chatMemory } from "../enterprise/memory.js";
import { requireBearer } from "./admin-routes.js";
import { readJsonBody, sendJson, type Router } from "./http.js";
import { HttpError } from "./types.js";

export interface EnterpriseRouteDeps { readonly manageToken: string; readonly env: NodeJS.ProcessEnv }

const STATUS: Readonly<Record<EnterpriseErrorCode, number>> = { invalid: 400, not_found: 404, conflict: 409, forbidden: 403, unsupported: 501 };
const POLL_MS = 500, HEARTBEAT_MS = 15_000;

function asHttpError(error: unknown): unknown {
  if (error instanceof HttpError || !(error instanceof Error)) return error;
  if (error instanceof EnterpriseError) return new HttpError(STATUS[error.code], error.message, error.code);
  return (error as NodeJS.ErrnoException).code === undefined ? new HttpError(400, error.message, "invalid") : error;
}

async function translated<T>(work: () => T | Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) { throw asHttpError(error); }
}

function requireManage(req: IncomingMessage, manageToken: string): void {
  if (!manageToken) throw new HttpError(403, "gestione spenta: imposta TALOS_BACKEND_MANAGE_TOKEN", "manage_disabled");
  requireBearer(req, [manageToken]);
}

async function streamMemory(req: IncomingMessage, res: ServerResponse, env: NodeJS.ProcessEnv): Promise<void> {
  const query = new URL(req.url ?? "", "http://localhost").searchParams, resumed = req.headers["last-event-id"];
  const { newer } = await translated(() => chatMemory(Object.fromEntries(query), env)), closed = new AbortController();
  let last = typeof resumed === "string" && resumed ? resumed : query.get("after") ?? undefined, quietSince = Date.now(), waiting = await translated(() => newer(last));
  res.once("close", () => closed.abort());
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" });
  res.write(": pronto\n\n");
  try {
    while (!closed.signal.aborted) {
      for (const event of waiting) {
        last = event.id;
        quietSince = Date.now();
        if (!res.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`)) await once(res, "drain", { signal: closed.signal });
      }
      if (Date.now() - quietSince > HEARTBEAT_MS) { quietSince = Date.now(); res.write(": attivo\n\n"); }
      await new Promise<void>(resolve => {
        const done = (): void => { clearTimeout(timer); closed.signal.removeEventListener("abort", done); resolve(); }, timer = setTimeout(done, POLL_MS);
        closed.signal.addEventListener("abort", done, { once: true });
      });
      if (!closed.signal.aborted) waiting = newer(last);
    }
  } catch (error) {
    if (!closed.signal.aborted) res.end(`event: problem\ndata: ${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })}\n\n`);
  }
}

export function addEnterpriseRoutes(router: Router, { manageToken, env }: EnterpriseRouteDeps): Router {
  return router
    .get("/api/admin/operations", (req, res) => {
      requireManage(req, manageToken);
      sendJson(res, 200, { operations: enterpriseOperations() });
    })
    .post("/api/admin/operations", async (req, res) => {
      requireManage(req, manageToken);
      const request = await readJsonBody(req);
      sendJson(res, 200, { result: await translated(() => runEnterpriseOperation(env, request)) ?? null });
    })
    .get("/api/admin/memory/stream", async (req, res) => {
      requireManage(req, manageToken);
      await streamMemory(req, res, env);
    });
}

export function addChatRoutes(router: Router, { manageToken, env }: EnterpriseRouteDeps, turns = new ChatTurns(env)): Router {
  return router
    .post("/api/admin/chat", async (req, res) => {
      requireManage(req, manageToken);
      const request = await readJsonBody<Readonly<Record<string, unknown>>>(req), turn = await translated(() => turns.start(request ?? {})), closed = new AbortController();
      res.once("close", () => closed.abort());
      if (res.destroyed) closed.abort();
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" });
      const beat = setInterval(() => { if (!res.destroyed) res.write(": attivo\n\n"); }, HEARTBEAT_MS);
      try { await turn.run(event => { if (!res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`); }, closed.signal); }
      finally { clearInterval(beat); res.end(); }
    })
    .post("/api/admin/chat/answer", async (req, res) => {
      requireManage(req, manageToken);
      const request = await readJsonBody<Readonly<Record<string, unknown>>>(req);
      sendJson(res, 200, { result: await translated(() => turns.answer(request ?? {})) });
    });
}
