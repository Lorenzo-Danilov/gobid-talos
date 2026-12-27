import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { addAdminRoutes } from "./admin-routes.js";
import { buildBackendConfig } from "./config.js";
import { addChatRoutes, addEnterpriseRoutes } from "./enterprise-routes.js";
import { Router, sendError, sendJson } from "./http.js";

export interface AdminServer { readonly server: Server; listen(): Promise<{ readonly host: string; readonly port: number }>; close(): Promise<void> }

export function createAdminServer(env: NodeJS.ProcessEnv): AdminServer {
  const { adminToken, manageToken, host, port } = buildBackendConfig(env), router = addChatRoutes(addEnterpriseRoutes(addAdminRoutes(new Router(), { adminToken, manageToken, env }), { manageToken, env }), { manageToken, env });
  const server = createServer((req, res) => {
    if (req.headers.origin) { sendJson(res, 403, { error: "origin not allowed" }); return; }
    void (async () => {
      const resolved = router.resolve(req.method ?? "GET", new URL(req.url ?? "", "http://localhost").pathname);
      if (!resolved) { sendJson(res, 404, { error: "rotta non trovata", code: "not_found" }); return; }
      await resolved.handler(req, res, resolved.match);
    })().catch(error => sendError(res, error));
  });
  return {
    server,
    listen: () => new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, host, () => resolve({ host, port: (server.address() as AddressInfo).port })); }),
    close: () => new Promise((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }),
  };
}
