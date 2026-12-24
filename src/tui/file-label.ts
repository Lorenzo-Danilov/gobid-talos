import { homedir, tmpdir } from "node:os";
import { fitLine, plainText, terminalWidth } from "./terminal-text.js";

const slashes = (path: string): string => path.replace(/\\/g, "/");
const folder = (path: string): string => slashes(path).replace(/\/+$/, "") + "/";
const TEMP_FOLDERS = ["/tmp/", "/private/tmp/", "/var/tmp/", "/var/folders/", "/private/var/folders/"];
const WINDOWS_TEMP = /^[a-z]:\/(?:.*\/)?(?:temp|tmp)\//i;

export function isTempPath(path: string, cwd: string = process.cwd()): boolean {
  const target = slashes(path);
  if (target.startsWith(folder(cwd))) return false;
  return [folder(tmpdir()), ...TEMP_FOLDERS].some(root => target.startsWith(root)) || WINDOWS_TEMP.test(target);
}

export function fileLabel(path: string, cwd: string = process.cwd()): string {
  const target = slashes(path);
  if (isTempPath(path, cwd)) return target.split("/").filter(Boolean).at(-1) ?? path;
  if (target.startsWith(folder(cwd))) return target.slice(folder(cwd).length) || path;
  const home = homedir();
  return home && home !== "/" && target.startsWith(folder(home)) ? "~/" + target.slice(folder(home).length) : path;
}

export function fitPath(path: string, width: number): string {
  if (width <= 0) return "";
  if (terminalWidth(path) <= width) return path;
  const parts = slashes(path).split("/").filter(Boolean);
  for (let start = 1; start < parts.length; start++) {
    const tail = "…/" + parts.slice(start).join("/");
    if (terminalWidth(tail) <= width) return tail;
  }
  return plainText(fitLine(parts.at(-1) ?? path, width));
}
