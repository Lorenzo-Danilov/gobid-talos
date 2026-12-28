import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const FOLDERS = new Set([".git", ".husky", ".vscode", ".idea", ".claude"]);
const FILES = new Set([".gitconfig", ".gitmodules", ".bashrc", ".bash_profile", ".bash_login", ".bash_logout", ".profile", ".zshrc", ".zshenv", ".zprofile", ".zlogin", ".npmrc", ".yarnrc", ".yarnrc.yml", ".pnpmfile.cjs", ".envrc", ".ripgreprc", ".mcp.json", ".claude.json"]);
const TALOS_SETTINGS = /(?:^|\/)\.talos\/(?:hooks\/|[^/]+\.json$)/;

function protectedName(path: string): string | undefined {
  const normal = path.replaceAll("\\", "/").toLowerCase(), parts = normal.split("/");
  return parts.find(part => FOLDERS.has(part)) ?? (FILES.has(parts.at(-1)!) ? parts.at(-1) : TALOS_SETTINGS.test(normal) ? ".talos" : undefined);
}

export function protectedFile(path: string, cwd: string): string | undefined {
  const target = resolve(cwd, path);
  let actual = target;
  try { actual = realpathSync(target); } catch { try { actual = join(realpathSync(dirname(target)), basename(target)); } catch { } }
  return protectedName(target.startsWith(resolve(cwd)) ? target.slice(resolve(cwd).length) : target) ?? (actual === target ? undefined : protectedName(actual));
}

export function protectedEditDetail(detail: string): boolean {
  return protectedName(detail.trim().replace(/^(?:append|elimina) /, "")) !== undefined;
}
