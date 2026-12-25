import { createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { talosConfigDir } from "../core/env-paths.js";
import { recordOrEmpty } from "../core/values.js";
import { configuredMcpServers, importMcpCandidates, type McpConnectionConfig } from "./config.js";

export type ProjectServerState = "pending" | "changed" | "approved" | "rejected";
export type ProjectServerDecision = "approved" | "rejected";
export interface ProjectMcpServer {
  readonly name: string;
  readonly config: McpConnectionConfig;
  readonly fingerprint: string;
  readonly state: ProjectServerState;
  readonly shadowed: boolean;
}
export interface ProjectMcpServers {
  readonly path: string;
  readonly servers: readonly ProjectMcpServer[];
  readonly skipped: readonly string[];
  readonly unreadable: boolean;
}

export function projectMcpFile(cwd: string): string { return join(cwd, ".mcp.json"); }
export function projectDecisionsFile(env: NodeJS.ProcessEnv): string { return join(talosConfigDir(env), "mcp-project-servers.json"); }

function projectKey(cwd: string): string {
  try { return realpathSync(cwd); } catch { return resolve(cwd); }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)]));
}

export function projectServerFingerprint(name: string, config: McpConnectionConfig): string {
  return createHash("sha256").update(JSON.stringify([name, canonical(config)])).digest("hex");
}

function decisions(env: NodeJS.ProcessEnv, cwd: string): Record<string, unknown> {
  try { return recordOrEmpty(recordOrEmpty(readConfigObject(projectDecisionsFile(env))["projects"])[projectKey(cwd)]); }
  catch { return {}; }
}

function stateOf(saved: unknown, fingerprint: string): ProjectServerState {
  const entry = recordOrEmpty(saved), decision = entry["decision"];
  if (decision !== "approved" && decision !== "rejected") return "pending";
  return entry["fingerprint"] === fingerprint ? decision : "changed";
}

function globalNames(env: NodeJS.ProcessEnv): readonly string[] {
  try { return Object.keys(configuredMcpServers(env)); } catch { return []; }
}

export function projectMcpServers(env: NodeJS.ProcessEnv, cwd: string): ProjectMcpServers {
  const path = projectMcpFile(cwd), empty = { path, servers: [], skipped: [], unreadable: false };
  if (!existsSync(path)) return empty;
  try {
    const { candidates, skipped } = importMcpCandidates(path, cwd), saved = decisions(env, cwd), taken = globalNames(env);
    const servers = candidates.map(({ name, config }) => {
      const fingerprint = projectServerFingerprint(name, config);
      return { name, config, fingerprint, state: stateOf(Object.hasOwn(saved, name) ? saved[name] : undefined, fingerprint), shadowed: taken.includes(name) };
    });
    return { path, servers, skipped, unreadable: false };
  } catch { return { ...empty, unreadable: true }; }
}

export function approvedProjectServers(env: NodeJS.ProcessEnv, cwd: string): Readonly<Record<string, McpConnectionConfig>> {
  if (!existsSync(projectMcpFile(cwd)) || !Object.keys(decisions(env, cwd)).length) return {};
  return Object.fromEntries(projectMcpServers(env, cwd).servers.filter(server => server.state === "approved" && !server.shadowed).map(server => [server.name, server.config]));
}

export function decideProjectServer(env: NodeJS.ProcessEnv, cwd: string, server: Pick<ProjectMcpServer, "name" | "fingerprint">, decision: ProjectServerDecision): boolean {
  const current = projectMcpServers(env, cwd).servers.find(item => item.name === server.name);
  if (!current || current.fingerprint !== server.fingerprint) return false;
  const path = projectDecisionsFile(env), key = projectKey(cwd);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  updateConfigObject(path, stored => {
    const projects = recordOrEmpty(stored["projects"]);
    return { ...stored, projects: { ...projects, [key]: { ...recordOrEmpty(projects[key]), [server.name]: { decision, fingerprint: server.fingerprint } } } };
  });
  return true;
}

export function globallyConfigured(env: NodeJS.ProcessEnv, name: string): boolean { return globalNames(env).includes(name); }

export function referencedVariables(config: McpConnectionConfig): readonly string[] {
  return [...new Set([...JSON.stringify(config).matchAll(/\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)/g)].map(match => match[1]!))].sort();
}
