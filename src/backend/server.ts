import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import type { Duplex } from "node:stream";
import { buildBackendConfig, type BackendConfig } from "./config.js";
import { UserStore } from "./users.js";
import { ConversationStore } from "./conversations.js";
import { AssetStore } from "./assets.js";
import { RoomMemoryAssetSink } from "./asset-events.js";
import { AuthService } from "./auth.js";
import { EngineBridge } from "./engine.js";
import { buildRouter } from "./routes.js";
import { addAdminRoutes } from "./admin-routes.js";
import { applyCors, sendError, sendJson } from "./http.js";
import { handleUpgrade, isChatUpgrade } from "./ws-handler.js";

export interface BackendServer {
  readonly config: BackendConfig;
  readonly server: Server;
  listen(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

export function createBackend(env: NodeJS.ProcessEnv = process.env): BackendServer {
  const config = buildBackendConfig(env);
  if (!config.jwtSecret) {
    (config as { jwtSecret: string }).jwtSecret = randomSecret();
    process.stderr.write(
      "[backend] TALOS_BACKEND_JWT_SECRET non impostato: uso un segreto effimero (i token non sopravvivono al riavvio)\n",
    );
  }

  const users = UserStore.open(config.dataDir);
  const conversations = ConversationStore.open(config.dataDir, config.sessionDir);
  const assetSink = RoomMemoryAssetSink.open(config.sessionDir, "assets");
  const assets = AssetStore.open(config.dataDir, assetSink);
  const auth = new AuthService(users, config);
  const engine = new EngineBridge(config);
  const router = addAdminRoutes(buildRouter({ auth, conversations, assets, engine, config }), { adminToken: config.adminToken, env });

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers["origin"];
    if (origin && !config.corsOrigins.includes(origin)) {
      sendJson(res, 403, { error: "origin not allowed" });
      return;
    }
    applyCors(res, typeof origin === "string" ? origin : undefined, config);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    void handleRequest(req, res, router);
  });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex) => {
    const origin = req.headers["origin"];
    if (origin && !config.corsOrigins.includes(origin)) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    if (!isChatUpgrade(req)) {
      socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
      return;
    }
    handleUpgrade(req, socket, { auth, conversations, engine });
  });

  return {
    config,
    server,
    listen() {
      return new Promise((resolve) => {
        server.listen(config.port, config.host, () => resolve({ host: config.host, port: config.port }));
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

async function handleRequest(req: IncomingMessage, res: ServerResponse, router: ReturnType<typeof buildRouter>): Promise<void> {
  try {
    const url = new URL(req.url ?? "", "http://localhost");
    const resolved = router.resolve(req.method ?? "GET", url.pathname);
    if (!resolved) {
      sendJson(res, 404, { error: "rotta non trovata", code: "not_found" });
      return;
    }
    await resolved.handler(req, res, resolved.match);
  } catch (err) {
    sendError(res, err);
  }
}

function randomSecret(): string {
  return randomBytes(32).toString("base64url");
}
