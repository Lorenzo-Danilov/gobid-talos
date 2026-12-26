import { sha256Hex } from "../core/sha256.js";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, constants } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { validateSessionId } from "../core/session.js";
const cwdEpochs = new Map<string, string>();
export function hookEnvironmentFile(env: NodeJS.ProcessEnv, sessionId: unknown, create = false, kind: "session" | "cwd" = "session"): string | undefined {
  const explicit = env["CLAUDE_ENV_FILE"];
  if (!explicit && typeof sessionId !== "string") return;
  let owner: string; try { owner = validateSessionId(String(sessionId)); } catch { owner = "external-" + sha256Hex(String(sessionId)); }
  const base = explicit ? resolve(explicit) : join(talosConfigDir(env), "hook-env", owner + ".sh");
  const file = base + (kind === "cwd" ? ".cwd" + (cwdEpochs.get(base) ?? "") : "");
  if (create) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const fd = openSync(file, constants.O_CREAT | constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0), 0o600); closeSync(fd);
  }
  if (!existsSync(file)) return;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw new Error("File ambiente hook non valido o oltre 1 MiB");
  return file;
}
export function resetCwdHookEnvironment(env: NodeJS.ProcessEnv, sessionId: unknown): void {
  const oldFile = hookEnvironmentFile(env, sessionId, false, "cwd");
  const sessionFile = hookEnvironmentFile(env, sessionId, true, "session");
  if (!sessionFile) return;
  cwdEpochs.set(sessionFile, "." + randomUUID());
  if (oldFile) rmSync(oldFile, {force: true});
}
export function plainHookEnvironment(text: string, windows = process.platform === "win32"): Record<string, string> | undefined {
  if (text.length > 1024 * 1024) return;
  const result: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const match = /^(?:(?:export|declare -x) )?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line); if (!match) return;
    let value = "", rest = match[2]!;
    while (rest) {
      if (rest[0] === "'") { const end = rest.indexOf("'", 1); if (end < 0) return; value += rest.slice(1, end); rest = rest.slice(end + 1); }
      else if (rest[0] === '"') {
        let index = 1, closed = false;
        for (; index < rest.length; index++) {
          const char = rest[index]!;
          if (char === '"') { closed = true; break; }
          if (char === "\\") { const next = rest[++index]; if (!next || !['$', '`', '"', "\\"].includes(next)) return; value += next; }
          else { if (char === "$" || char === "`") return; value += char; }
        }
        if (!closed) return; rest = rest.slice(index + 1);
      } else { const part = /^[A-Za-z0-9_@%+=:,./-]+/.exec(rest); if (!part) return; value += part[0]; rest = rest.slice(part[0].length); }
    }
    if (!windows || !/[\\/]/.test(value)) Object.defineProperty(result, match[1]!, { value, enumerable: true, configurable: true });
    if (Object.keys(result).length > 256) return;
  }
  return result;
}
export function readPlainHookEnvironment(file: string): Record<string, string> | undefined { return plainHookEnvironment(readFileSync(file, "utf8")); }
