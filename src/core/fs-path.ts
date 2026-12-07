import {homedir} from "node:os";
import {join, resolve} from "node:path";

export function normalizeFsPath(path: string): string {
  if (process.platform !== "win32") return path;
  const match = /^\/([a-zA-Z])\/(.*)$/.exec(path);
  return match ? `${match[1]!.toUpperCase()}:/${match[2]}` : path;
}
export function expandHomePath(path: string): string {
  return path === "~" ? homedir() : path.startsWith("~/") || path.startsWith("~\\") ? join(homedir(), path.slice(2)) : path;
}
export function resolveFsPath(cwd: string, raw: string): string {
  return resolve(cwd, normalizeFsPath(expandHomePath(raw)));
}
