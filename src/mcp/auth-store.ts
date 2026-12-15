import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { type McpConnectionConfig } from "./config.js";
import { recordOrEmpty } from "../core/values.js";

export interface McpCredential {
  readonly resource: string;
  readonly issuer: string;
  readonly tokenEndpoint: string;
  readonly revocationEndpoint?: string;
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly redirectUri: string;
  readonly accessToken?: string;
  readonly refreshToken?: string;
  readonly expiresAt?: number;
  readonly scope?: string;
  readonly tokenAuthMethod?: string;
}
const credentialsFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "mcp-credentials.json");
export const credentialKey = (name: string, config: McpConnectionConfig): string => createHash("sha256")
  .update(JSON.stringify([name, config.url, config.oauth ?? null])).digest("hex");
export function readMcpCredential(env: NodeJS.ProcessEnv, key: string): McpCredential | undefined {
  const value = recordOrEmpty(recordOrEmpty(readConfigObject(credentialsFile(env))["servers"])[key]);
  return typeof value["clientId"] === "string" && typeof value["resource"] === "string" ? value as unknown as McpCredential : undefined;
}
export function writeMcpCredential(env: NodeJS.ProcessEnv, key: string, value: McpCredential | null): void {
  const file = credentialsFile(env); mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  updateConfigObject(file, current => { const servers = { ...recordOrEmpty(current["servers"]) };
    if (value) servers[key] = value; else delete servers[key];
    return { ...current, servers }; });
}
export function replaceMcpCredential(env: NodeJS.ProcessEnv, key: string, expected: McpCredential, value: McpCredential): boolean {
  let replaced = false;
  updateConfigObject(credentialsFile(env), current => {
    const servers = { ...recordOrEmpty(current["servers"]) };
    if (JSON.stringify(servers[key]) === JSON.stringify(expected)) { servers[key] = value; replaced = true; }
    return { ...current, servers };
  });
  return replaced;
}
export function mcpAuthStatus(env: NodeJS.ProcessEnv, name: string, config: McpConnectionConfig): "signed-in" | "refreshable" | "none" {
  const stored = readMcpCredential(env, credentialKey(name, config));
  if (stored?.accessToken && (!stored.expiresAt || stored.expiresAt > Date.now() + 30000)) return "signed-in";
  return stored?.refreshToken ? "refreshable" : "none";
}
