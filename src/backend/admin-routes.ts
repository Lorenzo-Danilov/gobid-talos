import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { enterpriseView } from "../core/enterprise-view.js";
import { TALOS_VERSION } from "../core/version.js";
import { IntegrationError } from "../integrations/definition.js";
import { runUsage, type IntegrationRun } from "../integrations/runs.js";
import { IntegrationStore } from "../integrations/store.js";
import { sendJson, type Router } from "./http.js";
import { HttpError } from "./types.js";

export interface AdminRouteDeps { readonly adminToken: string; readonly manageToken?: string; readonly env: NodeJS.ProcessEnv }

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

export function requireBearer(req: IncomingMessage, accepted: readonly string[]): void {
  const known = accepted.filter(Boolean);
  if (!known.length) throw new HttpError(403, "accesso amministrativo spento: imposta TALOS_BACKEND_ADMIN_TOKEN", "admin_disabled");
  const supplied = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "";
  if (!known.filter(token => timingSafeEqual(digest(supplied), digest(token))).length) throw new HttpError(401, "token amministrativo non valido", "unauthorized");
}

function found<T>(read: () => T): T {
  try { return read(); }
  catch (error) {
    if (error instanceof IntegrationError) throw new HttpError(404, error.message, "not_found");
    throw error;
  }
}

function publicRun(run: IntegrationRun) {
  const { pid: _pid, ...visible } = run;
  return { ...visible, usage: runUsage(run) };
}

function runSummary(run: IntegrationRun) {
  const { steps, ...rest } = publicRun(run);
  return { ...rest, stepCount: steps.length };
}

export function addAdminRoutes(router: Router, { adminToken, manageToken = "", env }: AdminRouteDeps): Router {
  const accepted = [adminToken, manageToken];
  const store = new IntegrationStore(env);
  return router
    .get("/api/admin/enterprise", (req, res) => {
      requireBearer(req, accepted);
      sendJson(res, 200, { version: TALOS_VERSION, ...enterpriseView(env) });
    })
    .get("/api/admin/integrations", (req, res) => {
      requireBearer(req, accepted);
      const { integrations, broken } = store.catalog();
      sendJson(res, 200, { broken, integrations: integrations.map(({ nodes, edges: _edges, ...item }) => {
        const [last] = store.runs(item.id, 1);
        return { ...item, nodeCount: nodes.length, ...(last ? { lastRun: runSummary(last) } : {}) };
      }) });
    })
    .get("/api/admin/integrations/:id", (req, res, { params }) => {
      requireBearer(req, accepted);
      sendJson(res, 200, found(() => store.read(params["id"])));
    })
    .get("/api/admin/integrations/:id/runs", (req, res, { params }) => {
      requireBearer(req, accepted);
      sendJson(res, 200, { runs: found(() => store.runs(params["id"])).map(runSummary) });
    })
    .get("/api/admin/integrations/:id/runs/:run", (req, res, { params }) => {
      requireBearer(req, accepted);
      sendJson(res, 200, found(() => publicRun(store.run(params["id"], params["run"]))));
    });
}
