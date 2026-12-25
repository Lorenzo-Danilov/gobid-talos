import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function envText(env: NodeJS.ProcessEnv, name: string): string {
  return String(env[name] ?? "").trim();
}

export function scopedEnvName(providerId: string, suffix: "API_KEY" | "BASE_URL"): string {
  return `TALOS_${providerId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_${suffix}`;
}

export function homeDirFromEnv(env: NodeJS.ProcessEnv): string {
  const home = nonEmpty(env["HOME"]);
  const profile = nonEmpty(env["USERPROFILE"]);
  const configured = process.platform === "win32"
    ? profile ?? home
    : home ?? profile;
  return configured ?? homedir();
}

export function talosConfigDir(env: NodeJS.ProcessEnv): string {
  return nonEmpty(env["TALOS_CONFIG_DIR"]) ?? join(homeDirFromEnv(env), ".talos");
}

export function projectStateDir(cwd: string, env: NodeJS.ProcessEnv): string {
  let canonical = resolve(cwd);
  try { canonical = realpathSync.native(canonical); } catch { }
  if (process.platform === "win32") canonical = canonical.toLowerCase();
  const name = (basename(canonical).replace(/[^a-zA-Z0-9._-]/g, "_") || "workspace").slice(0, 60);
  const digest = createHash("sha256").update(canonical).digest("hex").slice(0, 24);
  return resolve(cwd, talosConfigDir(env), "projects", `${name}-${digest}`);
}

export function defaultSessionDir(cwd: string, env: NodeJS.ProcessEnv): string {
  return join(projectStateDir(cwd, env), "sessions");
}

export function defaultMemoryDir(cwd: string, env: NodeJS.ProcessEnv): string {
  if (/^(0|false|no|off)$/i.test(env["TALOS_AUTO_MEMORY"]?.trim() ?? "")) return "";
  const explicit = nonEmpty(env["TALOS_MEMORY_DIR"]);
  if (explicit) return resolve(cwd, explicit);
  return join(projectStateDir(cwd, env), "memory");
}
