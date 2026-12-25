import { createRequire } from "node:module";
import { proxyUrl } from "../providers/registry.js";
import { applyCorporateTls } from "./corporate-tls.js";

type HttpWithProxy = typeof import("node:http") & { setGlobalProxyFromEnv?(env: Readonly<Record<string, string>>): () => void };

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;
let applied: string | undefined;
let restore: (() => void) | undefined;

export function proxySettings(env: NodeJS.ProcessEnv): Readonly<Record<string, string>> | undefined {
  const proxy = proxyUrl(env);
  if (!proxy) return undefined;
  const direct = (env["NO_PROXY"] ?? env["no_proxy"] ?? "").split(",").map(host => host.trim()).filter(Boolean);
  return { HTTPS_PROXY: env["HTTPS_PROXY"] || proxy, HTTP_PROXY: env["HTTP_PROXY"] || proxy, NO_PROXY: [...new Set([...direct, ...LOCAL_HOSTS])].join(",") };
}

function applyProxy(env: NodeJS.ProcessEnv): void {
  const settings = proxySettings(env), fingerprint = settings && JSON.stringify(settings);
  if (fingerprint === applied) return;
  restore?.(); restore = undefined; applied = fingerprint;
  if (!settings || process.versions["bun"]) return;
  restore = (createRequire(import.meta.url)("node:http") as HttpWithProxy).setGlobalProxyFromEnv?.(settings);
}

export function applyNetworkSettings(env: NodeJS.ProcessEnv): void {
  applyProxy(env);
  applyCorporateTls(env);
}
