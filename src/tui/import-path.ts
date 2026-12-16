import { join, resolve } from "node:path";
import { homeDirFromEnv } from "../core/env-paths.js";

export function normalizeImportPath(raw: string, env: NodeJS.ProcessEnv, cwd: string, platform: NodeJS.Platform = process.platform): string {
  let path = raw.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  if (path === "~") path = homeDirFromEnv(env);
  else if (path.startsWith("~/")) path = join(homeDirFromEnv(env), path.slice(2));
  if (platform !== "win32" && /^[a-z]:[\\/]/i.test(path)) path = `/mnt/${path[0]!.toLowerCase()}/${path.slice(3).replace(/\\/g, "/")}`;
  return resolve(cwd, path);
}
