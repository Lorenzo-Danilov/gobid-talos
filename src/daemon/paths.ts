import { createHash } from "node:crypto";
import { mkdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";

const MAX_SOCKET_PATH = 100;

function userTag(): string {
  return typeof process.getuid === "function" ? String(process.getuid()) : "user";
}

export function agentSocketPath(env: NodeJS.ProcessEnv, version: string, platform: NodeJS.Platform = process.platform): string {
  const configDir = talosConfigDir(env);
  const name = `agent-${version.replace(/[^\w.-]/g, "_")}.sock`;
  if (platform === "win32") {
    const digest = createHash("sha256").update(configDir).digest("hex").slice(0, 16);
    return `\\\\.\\pipe\\talos-${digest}-${name}`;
  }
  const preferred = join(configDir, "run", name);
  if (preferred.length <= MAX_SOCKET_PATH) return preferred;
  const digest = createHash("sha256").update(configDir).digest("hex").slice(0, 16);
  return join(tmpdir(), `talos-${userTag()}`, `${digest}-${name}`);
}

export function preparePrivateDirectory(socketPath: string, platform: NodeJS.Platform = process.platform): void {
  if (platform === "win32") return;
  const directory = socketPath.slice(0, socketPath.lastIndexOf("/"));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
}
