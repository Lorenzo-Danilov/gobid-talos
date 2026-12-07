import { homedir } from "node:os";
import { join, isAbsolute, resolve } from "node:path";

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
}

function resolvePath(p: string, base: string): string {
  return isAbsolute(p) ? p : resolve(base, p);
}

export function buildBackendConfig(env: NodeJS.ProcessEnv = process.env): BackendConfig {
  const cwd = env["TALOS_BACKEND_CWD"] ?? process.cwd();
  const home = homedir();
  const dataDir = env["TALOS_BACKEND_DATA_DIR"]
    ? resolvePath(env["TALOS_BACKEND_DATA_DIR"], cwd)
    : join(home, ".talos", "backend");
  const sessionDir = env["TALOS_BACKEND_SESSION_DIR"]
    ? resolvePath(env["TALOS_BACKEND_SESSION_DIR"], cwd)
    : join(dataDir, "sessions");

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
  return {
    port: Number.isFinite(port) && port > 0 ? port : 8787,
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
  };
}
