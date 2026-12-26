import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homeDirFromEnv, talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { recordOrEmpty } from "../core/values.js";
import { mcpTimeLimits, type McpTimeLimits } from "./time-limits.js";

export interface McpConnectionConfig extends McpTimeLimits {
  readonly startup?: "eager" | "lazy";
  readonly alwaysLoad?: boolean;
  readonly enabled?: boolean;
  readonly oauth?: { readonly clientId?: string; readonly callbackPort?: number; readonly authServerMetadataUrl?: string; readonly scopes?: string; readonly clientMetadataUrl?: string };
  readonly headersHelper?: string;
  readonly authCommand?: { readonly command: string; readonly args?: readonly string[] };
  readonly command?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly type?: "stdio" | "http" | "sse" | "ws";
}
export interface McpImportCandidate { readonly name: string; readonly config: McpConnectionConfig; readonly source: string }
function stringMap(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  const result = recordOrEmpty(value);
  if (Object.values(result).some(item => typeof item !== "string") || typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Env e header devono contenere valori testuali");
  return result as Record<string, string>;
}
export function normalizeMcpConfig(value: unknown): McpConnectionConfig {
  const item = recordOrEmpty(value);
  if (item["type"] !== undefined && !["stdio", "http", "streamable-http", "sse", "ws", "websocket"].includes(String(item["type"]))) throw new Error("Trasporto MCP non supportato");
  if (item["enabled_tools"] !== undefined || item["disabled_tools"] !== undefined)
    throw new Error("Filtri degli strumenti presenti: importa una configurazione senza filtri oppure mantienila nella sorgente");
  const enabled = item["disabled"] !== true && item["enabled"] !== false;
  const auth = recordOrEmpty(item["authCommand"]);
  if (item["authCommand"] !== undefined && (typeof auth["command"] !== "string" || !auth["command"].trim()
    || auth["args"] !== undefined && (!Array.isArray(auth["args"]) || auth["args"].some(arg => typeof arg !== "string")))) throw new Error("Comando di autenticazione non valido");
  if (item["startup"] !== undefined && item["startup"] !== "eager" && item["startup"] !== "lazy") throw new Error("startup deve essere eager oppure lazy");
  if (item["alwaysLoad"] !== undefined && typeof item["alwaysLoad"] !== "boolean") throw new Error("alwaysLoad deve essere true oppure false");
  const shared = { ...(item["alwaysLoad"] === true ? { alwaysLoad: true } : {}), ...mcpTimeLimits(item), ...(!enabled ? { enabled: false } : {}), ...(item["startup"] !== undefined ? { startup: item["startup"] as "eager" | "lazy" } : {}), ...(typeof auth["command"] === "string" ? { authCommand: { command: auth["command"], args: auth["args"] as string[] | undefined } } : {}) };
  if (typeof item["url"] === "string") {
    const url = new URL(item["url"]);
    if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) throw new Error("URL MCP non valido");
    const headers = { ...stringMap(item["http_headers"]), ...stringMap(item["headers"]) };
    for (const [key, variable] of Object.entries(stringMap(item["env_http_headers"]) ?? {})) headers[key] = `\${${variable}}`;
    if (typeof item["bearer_token_env_var"] === "string") headers["Authorization"] = `Bearer \${${item["bearer_token_env_var"]}}`;
    try { new Headers(headers); } catch { throw new Error("Header MCP non validi: controlla nomi e valori senza ritorni a capo"); }
    if (url.username || url.password || url.hash) throw new Error("Usa header o OAuth per le credenziali MCP");
    const oauth = recordOrEmpty(item["oauth"]);
    if (item["oauth"] !== undefined && (!item["oauth"] || typeof item["oauth"] !== "object" || Array.isArray(item["oauth"]))) throw new Error("oauth deve essere un oggetto JSON");
    if (oauth["callbackPort"] !== undefined && (!Number.isInteger(oauth["callbackPort"]) || Number(oauth["callbackPort"]) < 1 || Number(oauth["callbackPort"]) > 65535)) throw new Error("Porta OAuth non valida");
    for (const key of ["clientId", "authServerMetadataUrl", "scopes", "clientMetadataUrl"]) if (oauth[key] !== undefined && typeof oauth[key] !== "string") throw new Error("Configurazione OAuth non valida");
    return { ...shared, type: (url.protocol === "ws:" || url.protocol === "wss:" ? "ws" : item["type"] === "sse" ? "sse" : "http") as McpConnectionConfig["type"], url: url.href, headers,
      ...(item["env"] !== undefined ? { env: stringMap(item["env"]) } : {}),
      ...(item["oauth"] !== undefined ? { oauth: { clientId: oauth["clientId"] as string | undefined, callbackPort: oauth["callbackPort"] as number | undefined,
        authServerMetadataUrl: oauth["authServerMetadataUrl"] as string | undefined, scopes: oauth["scopes"] as string | undefined,
        ...(oauth["clientMetadataUrl"] ? { clientMetadataUrl: oauth["clientMetadataUrl"] as string } : {}) } } : {}),
      ...(typeof item["headersHelper"] === "string" ? { headersHelper: item["headersHelper"] } : {}),
      ...(typeof item["cwd"] === "string" ? { cwd: item["cwd"] } : {}) };
  }
  if (typeof item["command"] !== "string" || !item["command"].trim()) throw new Error("Comando MCP mancante");
  if (item["args"] !== undefined && (!Array.isArray(item["args"]) || item["args"].some(arg => typeof arg !== "string")))
    throw new Error("Argomenti MCP non validi");
  return { ...shared, type: "stdio", command: item["command"], args: item["args"] as string[] | undefined,
    env: stringMap(item["env"]), cwd: typeof item["cwd"] === "string" ? item["cwd"] : undefined };
}
export function mcpOAuthConfig(config: McpConnectionConfig, env: NodeJS.ProcessEnv): McpConnectionConfig {
  const expand = (text: string) => text.replace(/\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, key: string, fallback?: string) => {
    const value = env[key] ?? fallback; if (value === undefined) throw new Error(`Variabile d'ambiente richiesta: ${key}`); return value;
  });
  return { ...config, ...(config.url ? { url: expand(config.url) } : {}), ...(config.oauth ? { oauth: { ...config.oauth,
    ...(config.oauth.clientId ? { clientId: expand(config.oauth.clientId) } : {}),
    ...(config.oauth.clientMetadataUrl ? { clientMetadataUrl: expand(config.oauth.clientMetadataUrl) } : {}),
    ...(config.oauth.authServerMetadataUrl ? { authServerMetadataUrl: expand(config.oauth.authServerMetadataUrl) } : {}) } } : {}) };
}
export function setMcpServer(env: NodeJS.ProcessEnv, name: string, config: McpConnectionConfig | null): void {
  if (!/^[\w.-]{1,100}$/.test(name) || ["__proto__", "constructor", "prototype"].includes(name)) throw new Error("Nome server non valido");
  const path = mcpConfigPath(env); mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  updateConfigObject(path, current => { const servers = { ...recordOrEmpty(current["mcpServers"]) };
    if (config) servers[name] = normalizeMcpConfig(config); else delete servers[name];
    return { ...current, mcpServers: servers }; });
}
export function mcpConfigPath(env: NodeJS.ProcessEnv): string { return join(talosConfigDir(env), "mcp.json"); }
export function configuredMcpServers(env: NodeJS.ProcessEnv): Readonly<Record<string, McpConnectionConfig>> {
  return recordOrEmpty(readConfigObject(mcpConfigPath(env))["mcpServers"]) as Record<string, McpConnectionConfig>;
}
export function importMcpCandidates(path: string, cwd: string): { candidates: McpImportCandidate[]; skipped: string[] } {
  if (statSync(path).size > 2 * 1024 * 1024) throw new Error("File MCP troppo grande (massimo 2 MiB)");
  const text = readFileSync(path, "utf8");
  const toml = (globalThis as unknown as { Bun?: { TOML?: { parse(text: string): unknown } } }).Bun?.TOML;
  if (path.endsWith(".toml") && !toml) throw new Error("Import TOML richiede la CLI Bun; puoi usare un export JSON");
  const data = recordOrEmpty(path.endsWith(".toml") ? toml!.parse(text) : JSON.parse(text));
  const maps = [recordOrEmpty(data["mcpServers"]), recordOrEmpty(data["mcp_servers"]), recordOrEmpty(data["servers"]), recordOrEmpty(recordOrEmpty(data["mcp"])["servers"]),
    recordOrEmpty(recordOrEmpty(recordOrEmpty(data["projects"])[cwd])["mcpServers"])];
  const candidates: McpImportCandidate[] = [], skipped: string[] = [];
  for (const [name, raw] of Object.entries(maps.reduce((all, map) => ({ ...all, ...map }), {}))) {
    try {
      if (!/^[\w.-]{1,100}$/.test(name) || ["__proto__", "constructor", "prototype"].includes(name)) throw new Error("Nome server non valido");
      const config = normalizeMcpConfig(raw);
      candidates.push({ name, source: path, config: { ...config,
        ...(config.command ? { cwd: config.cwd ? resolve(dirname(path), config.cwd) : cwd } : {}) } });
    } catch (error) { skipped.push(`${name}: ${(error as Error).message}`); }
  }
  return { candidates, skipped };
}
export function saveMcpCandidates(env: NodeJS.ProcessEnv, candidates: readonly McpImportCandidate[]): { imported: string[]; conflicts: string[] } {
  const path = mcpConfigPath(env), imported: string[] = [], conflicts: string[] = [];
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  updateConfigObject(path, current => {
    const servers = { ...recordOrEmpty(current["mcpServers"]) };
    for (const item of candidates) {
      if (Object.hasOwn(servers, item.name)) { conflicts.push(item.name); continue; }
      servers[item.name] = normalizeMcpConfig(item.config); imported.push(item.name);
    }
    return { ...current, mcpServers: servers };
  });
  return { imported, conflicts };
}
export function mcpImportSources(env: NodeJS.ProcessEnv, cwd: string): readonly { label: string; path: string }[] {
  const home = homeDirFromEnv(env);
  return [
    { label: "Codex", path: join(env["CODEX_HOME"] || join(home, ".codex"), "config.toml") },
    { label: "Claude Code · utente", path: join(home, ".claude.json") },
    { label: "Claude Code · progetto", path: join(cwd, ".mcp.json") },
    { label: "Claude Code · MCP", path: join(home, ".claude", "mcp.json") },
    { label: "Cursor · utente", path: join(home, ".cursor", "mcp.json") },
    { label: "Cursor · progetto", path: join(cwd, ".cursor", "mcp.json") },
    { label: "VS Code · progetto", path: join(cwd, ".vscode", "mcp.json") },
    { label: "VS Code · utente", path: join(home, ".config", "Code", "User", "mcp.json") },
    { label: "Gemini CLI", path: join(home, ".gemini", "settings.json") },
  ].filter(source => existsSync(source.path));
}
