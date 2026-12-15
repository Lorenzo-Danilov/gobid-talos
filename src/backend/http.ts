import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "./types.js";
import type { BackendConfig } from "./config.js";

export interface RouteMatch {
  readonly params: Record<string, string>;
}

export async function readJsonBody<T = unknown>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new HttpError(413, "body troppo grande", "payload_too_large");
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, "JSON non valido", "invalid_json");
  }
}

export async function readBinary(req: IncomingMessage, maxBytes = 10 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new HttpError(413, "body troppo grande", "payload_too_large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export function applyCors(res: ServerResponse, origin: string | undefined, config: BackendConfig): void {
  const allowed = config.corsOrigins.includes("*")
    ? "*"
    : origin && config.corsOrigins.includes(origin)
      ? origin
      : config.corsOrigins[0] ?? "";
  if (allowed) res.setHeader("Access-Control-Allow-Origin", allowed);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "86400");
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(payload);
}

export function sendBinary(
  res: ServerResponse,
  status: number,
  data: Buffer,
  mime: string,
  filename?: string,
): void {
  const headers: Record<string, string> = {
    "Content-Type": mime || "application/octet-stream",
    "Content-Length": String(data.length),
  };
  if (filename) {
    const safe = filename.replace(/["\\\r\n]/g, "_");
    headers["Content-Disposition"] = `attachment; filename="${safe}"`;
  }
  res.writeHead(status, headers);
  res.end(data);
}

export function sendError(res: ServerResponse, err: unknown): void {
  if (err instanceof HttpError) {
    sendJson(res, err.status, { error: err.message, code: err.code });
    return;
  }
  const message = err instanceof Error ? err.message : "errore interno";
  sendJson(res, 500, { error: message, code: "internal_error" });
}

export type Method = "GET" | "POST" | "PATCH" | "DELETE";

export type Handler = (
  req: IncomingMessage,
  res: ServerResponse,
  match: RouteMatch,
) => Promise<void> | void;

interface Route {
  readonly method: Method;
  readonly pattern: string;
  readonly segments: readonly string[];
  readonly handler: Handler;
}

export class Router {
  private readonly routes: Route[] = [];

  add(method: Method, pattern: string, handler: Handler): this {
    this.routes.push({ method, pattern, segments: pattern.split("/").filter(Boolean), handler });
    return this;
  }

  get(p: string, h: Handler): this { return this.add("GET", p, h); }
  post(p: string, h: Handler): this { return this.add("POST", p, h); }
  patch(p: string, h: Handler): this { return this.add("PATCH", p, h); }
  delete(p: string, h: Handler): this { return this.add("DELETE", p, h); }

  resolve(method: string, path: string): { handler: Handler; match: RouteMatch } | null {
    const parts = path.split("/").filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method) continue;
      if (route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < route.segments.length; i += 1) {
        const seg = route.segments[i]!;
        const val = parts[i]!;
        if (seg.startsWith(":")) params[seg.slice(1)] = decodeURIComponent(val);
        else if (seg !== val) { ok = false; break; }
      }
      if (ok) return { handler: route.handler, match: { params } };
    }
    return null;
  }
}
