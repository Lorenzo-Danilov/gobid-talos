import { chmodSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Socket } from "node:net";
import { firstConnection, reachableAddress } from "./sandbox-network-connect.js";
import { normalizeSandboxNetworkRules, resolveSandboxNetworkAddresses, type SandboxNetworkRules } from "./sandbox-network-policy.js";

export async function startSandboxNetworkProxy(socketPath: string, input: SandboxNetworkRules, options: {
  signal?: AbortSignal;
  lookup?: (host: string) => Promise<readonly { address: string; family: number }[]>;
  onDenied?: (host: string) => void;
} = {}): Promise<{ socketPath: string; close(): Promise<void> }> {
  const rules = normalizeSandboxNetworkRules(input), sockets = new Set<Socket>();
  let closed = false, closing: Promise<void> | undefined;
  const track = (socket: Socket) => { sockets.add(socket); socket.once("close", () => sockets.delete(socket)); socket.setTimeout(15000, () => socket.destroy()); return socket; };
  const owner = { track, stopped: () => closed };
  const resolve = async (host: string, port: number) => {
    const addresses = await resolveSandboxNetworkAddresses(rules, host, port, options.lookup, options.signal).catch((error: unknown) => {
      if (!closed && !options.signal?.aborted) options.onDenied?.(host);
      throw error;
    });
    if (closed) throw new Error("Sandbox network proxy closed");
    return addresses;
  };
  const reject = (response: ServerResponse) => { if (!response.headersSent) response.writeHead(403, { Connection: "close" }); response.end(options.onDenied ? "Sandbox network destination denied: Talos asks the user whether to allow it after the turn" : "Sandbox network destination denied by the sandbox rules"); };
  const forward = async (request: IncomingMessage, response: ServerResponse) => {
    try {
      if (!request.url || !/^https?:\/\//.test(request.url)) throw new Error("Richiesta proxy assoluta richiesta");
      const url = new URL(request.url);
      if (url.username || url.password || url.hash) throw new Error("URL proxy non valida");
      const host = url.hostname.replace(/^\[|\]$/g, ""), port = Number(url.port || (url.protocol === "https:" ? 443 : 80)), address = await reachableAddress(await resolve(host, port), port, owner);
      if (request.destroyed || response.destroyed) return;
      const headers: Record<string, string | string[] | undefined> = { ...request.headers, host: url.host };
      for (const name of ["connection", "proxy-connection", "proxy-authorization", "proxy-authenticate", "keep-alive", "upgrade", ...(request.headers.connection ?? "").split(",").map(value => value.trim().toLowerCase())]) delete headers[name];
      headers["host"] = url.host;
      const upstream = (url.protocol === "https:" ? httpsRequest : httpRequest)({ hostname: address, port, servername: host, path: url.pathname + url.search, method: request.method, headers, agent: false }, incoming => {
        response.writeHead(incoming.statusCode ?? 502, incoming.headers); incoming.pipe(response);
        incoming.on("error", () => response.destroy());
      });
      upstream.on("socket", track); upstream.on("error", () => reject(response));
      request.on("aborted", () => upstream.destroy()); response.on("close", () => upstream.destroy()); request.pipe(upstream);
    } catch { reject(response); }
  };
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 15000, headersTimeout: 10000 }, (request, response) => void forward(request, response));
  server.on("connection", socket => { if (closed || sockets.size >= 128) socket.destroy(); else track(socket); });
  server.on("upgrade", (_request, socket) => socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"));
  server.on("connect", (request, raw, head) => {
    const client = raw as Socket;
    void (async () => {
      try {
        const authority = request.url ?? "", url = new URL("https://" + authority);
        if (!authority || /[\s/@?#\\]/.test(authority) || url.pathname !== "/") throw new Error("CONNECT non valido");
        const host = url.hostname.replace(/^\[|\]$/g, ""), port = Number(url.port || 443), addresses = await resolve(host, port);
        if (client.destroyed || closed) return;
        const upstream = (await firstConnection(addresses, port, owner).catch(() => undefined))?.socket;
        if (!upstream || client.destroyed || closed) { upstream?.destroy(); client.destroy(); return; }
        client.once("close", () => upstream.destroy()); upstream.once("error", () => client.destroy());
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n"); if (head.length) upstream.write(head); client.pipe(upstream); upstream.pipe(client);
      } catch { client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); }
    })();
  });
  await new Promise<void>((done, fail) => { server.once("error", fail); server.listen(socketPath, () => { server.removeListener("error", fail); done(); }); });
  chmodSync(socketPath, 0o600); server.unref();
  const close = (): Promise<void> => {
    if (closing) return closing;
    closed = true; options.signal?.removeEventListener("abort", abort);
    for (const socket of sockets) socket.destroy();
    closing = new Promise<void>(done => server.close(() => done())).then(() => { rmSync(socketPath, { force: true }); });
    return closing;
  };
  const abort = () => { void close().catch(() => {}); };
  options.signal?.addEventListener("abort", abort, { once: true }); if (options.signal?.aborted) await close();
  return { socketPath, close };
}
