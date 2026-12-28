import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface BackendConfig {
  readonly port: number;
  readonly host: string;
  readonly dataDir: string;
  readonly sessionDir: string;
  readonly cwd: string;
  readonly model: string;
  readonly jwtSecret: string;
  readonly tokenTtlSeconds: number;
  readonly corsOrigins: readonly string[];
  readonly autoApprove: boolean;
  readonly registrationToken: string;
  readonly adminToken: string;
  readonly manageToken: string;
}

export function buildBackendConfig(env: NodeJS.ProcessEnv = process.env): BackendConfig {
  const cwd = env["TALOS_BACKEND_CWD"] ?? process.cwd();
  const home = homedir();
  const dataDir = env["TALOS_BACKEND_DATA_DIR"]
    ? resolve(cwd, env["TALOS_BACKEND_DATA_DIR"])
    : join(home, ".talos", "backend");
  const sessionDir = env["TALOS_BACKEND_SESSION_DIR"]
    ? resolve(cwd, env["TALOS_BACKEND_SESSION_DIR"])
    : join(dataDir, "sessions");

  const anyPort = env["TALOS_BACKEND_PORT"] === "0";
  const port = Number(env["TALOS_BACKEND_PORT"] ?? env["PORT"] ?? 8787);
  const ttl = Number(env["TALOS_BACKEND_TOKEN_TTL"] ?? 60 * 60 * 24 * 7);

  const corsRaw = env["TALOS_BACKEND_CORS"] ?? "";
  const corsOrigins = corsRaw === "*" ? ["*"] : corsRaw.split(",").map((s) => s.trim()).filter(Boolean);

  const host = env["TALOS_BACKEND_HOST"] ?? "127.0.0.1";
  if (!["127.0.0.1", "::1", "localhost"].includes(host)) {
    throw new Error("Talos backend shares the host workspace and must bind to loopback. Use an authenticated local tunnel for remote access.");
  }
  const registrationToken = env["TALOS_BACKEND_REGISTRATION_TOKEN"] ?? "";
  if (registrationToken && registrationToken.length < 32) throw new Error("Registration token must contain at least 32 characters");
  const adminToken = env["TALOS_BACKEND_ADMIN_TOKEN"] ?? "";
  if (adminToken && adminToken.length < 32) throw new Error("Admin token must contain at least 32 characters");
  const manageToken = env["TALOS_BACKEND_MANAGE_TOKEN"] ?? "";
  if (manageToken && manageToken.length < 32) throw new Error("Manage token must contain at least 32 characters");
  if (manageToken && manageToken === adminToken) throw new Error("Manage token and admin token must be different");
  return {
    port: anyPort ? 0 : Number.isFinite(port) && port > 0 ? port : 8787,
    host,
    dataDir,
    sessionDir,
    cwd,
    model: env["TALOS_BACKEND_MODEL"] ?? env["TALOS_MODEL"] ?? "anthropic/claude-sonnet-4-6",
    jwtSecret: env["TALOS_BACKEND_JWT_SECRET"] ?? "",
    tokenTtlSeconds: Number.isFinite(ttl) && ttl > 0 ? ttl : 60 * 60 * 24 * 7,
    corsOrigins,
    autoApprove: env["TALOS_BACKEND_AUTO_APPROVE"] === "1",
    registrationToken,
    adminToken,
    manageToken,
  };
}
