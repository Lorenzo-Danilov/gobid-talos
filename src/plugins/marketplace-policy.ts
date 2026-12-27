import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { managedPolicy, ManagedPolicyError, type ManagedPolicy } from "../core/managed-policy.js";
import { permissionGlob } from "../core/permission-glob.js";

const SHORTHAND = /^[\w.*-]+\/[\w.*-]+$/;

function canonical(value: string): string | undefined {
  const text = value.trim();
  const full = SHORTHAND.test(text) && !text.startsWith(".") ? `https://github.com/${text}` : text;
  if (!/^https?:\/\//i.test(full)) return undefined;
  try {
    const url = new URL(full);
    if (url.username || url.password) return undefined;
    const path = url.pathname.replace(/\/+$/, "").replace(/\.git$/, "");
    return `${url.protocol}//${url.host}${url.hostname === "github.com" ? path.toLowerCase() : path}`;
  } catch { return undefined; }
}

export function permittedMarketplace(env: NodeJS.ProcessEnv, source: string, cwd = process.cwd(), policy: ManagedPolicy = managedPolicy(env)): boolean {
  const lists = policy.allowedMarketplaces;
  if (!lists && !policy.deniedMarketplaces?.length) return true;
  const folder = existsSync(resolve(cwd, source)), address = folder ? resolve(cwd, source) : canonical(source);
  const covers = (pattern: string, target: string): boolean => permissionGlob(folder ? pattern : canonical(pattern) ?? pattern, target);
  if (address !== undefined && policy.deniedMarketplaces?.some(pattern => covers(pattern, address))) return false;
  return !lists || address !== undefined && lists.every(list => list.some(pattern => covers(pattern, address)));
}

export function assertMarketplace(env: NodeJS.ProcessEnv, source: string, cwd?: string): void {
  if (!permittedMarketplace(env, source, cwd)) throw new ManagedPolicyError(`Le regole aziendali non permettono plugin da ${source}`);
}
