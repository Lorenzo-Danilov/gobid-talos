import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";


export type ShellKind = "posix" | "msys" | "powershell" | "cmd";

export const SHELL_CWD_ENV = "TALOS_CWD_FILE";

const cwds = new Map<string, string>();
const trackingDirectories = new Map<string, string>();

function key(sessionId: string | undefined, runCwd: string): string {
  return `${sessionId ?? ""}\u0000${resolve(runCwd)}`;
}

function isDirectory(path: string): boolean {
  try { return existsSync(path) && statSync(path).isDirectory(); } catch { return false; }
}

function within(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !rel.startsWith("../"));
}

export function shellKindOf(shell: string): ShellKind {
  const name = basename(shell).replace(/\.exe$/i, "").toLowerCase();
  if (name === "powershell" || name === "pwsh") return "powershell";
  if (name === "cmd") return "cmd";
  return process.platform === "win32" && (name === "bash" || name === "sh") ? "msys" : "posix";
}

export function shellCwd(sessionId: string | undefined, runCwd: string): string {
  const current = cwds.get(key(sessionId, runCwd));
  return current && isDirectory(current) ? current : runCwd;
}

export function trackCwd(kind: ShellKind, command: string, from?: string): { readonly command: string; readonly file?: string } {
  if (kind === "cmd") return { command };
  const directory = mkdtempSync(join(tmpdir(), "talos-cwd-"));
  const file = join(directory, "cwd");
  try { writeFileSync(file, "", { mode: 0o600, flag: "wx" }); }
  catch (error) { rmSync(directory, { recursive: true, force: true }); throw error; }
  trackingDirectories.set(file, directory);
  if (kind === "powershell") {
    const enter = from ? `Set-Location -LiteralPath '${from.replace(/'/g, "''")}'\n` : "";
    return { file, command: `${enter}${command}\n$__talos_ok = $?\n`
      + `try { (Get-Location).ProviderPath | Out-File -LiteralPath $env:${SHELL_CWD_ENV} -Encoding utf8 } catch {}\n`
      + "if (-not $__talos_ok) { exit 1 }" };
  }
  const target = from && kind === "msys" ? from.replace(/\\/g, "/") : from;
  const enter = target ? `cd -- '${target.replace(/'/g, "'\\''")}' 2>/dev/null\n` : "";
  const pwd = kind === "msys" ? "pwd -W" : "pwd -P";
  return { file, command: `${enter}{ ${command}\n}\n__talos_ec=$?\n${pwd} > "$${SHELL_CWD_ENV}" 2>/dev/null\nexit $__talos_ec` };
}

export function startIn(kind: ShellKind, command: string, from?: string): string {
  if (!from) return command;
  if (kind === "powershell") return `Set-Location -LiteralPath '${from.replace(/'/g, "''")}'\n${command}`;
  if (kind === "cmd") return `cd /d "${from}" & ${command}`;
  const target = kind === "msys" ? from.replace(/\\/g, "/") : from;
  return `cd -- '${target.replace(/'/g, "'\\''")}' 2>/dev/null\n${command}`;
}

export type CwdOutcome = { readonly changed?: string; readonly reset?: string };

export function settleCwd(file: string | undefined, sessionId: string | undefined, runCwd: string, roots: readonly string[] = []): CwdOutcome {
  if (!file) return {};
  let reported = "";
  try { reported = readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim(); } catch { return {}; }
  finally { discardCwdFile(file); }
  if (!reported || !isDirectory(reported)) return {};
  const previous = shellCwd(sessionId, runCwd);
  const next = realpathSync(reported);
  if (![runCwd, ...roots].some(root => {try{return within(realpathSync(root), next);}catch{return false;}})) {
    cwds.delete(key(sessionId, runCwd));
    return { reset: next, ...(resolve(previous) !== resolve(runCwd) ? {changed: resolve(runCwd)} : {}) };
  }
  cwds.set(key(sessionId, runCwd), next);
  const same = process.platform === "win32" ? next.toLowerCase() === resolve(previous).toLowerCase() : next === resolve(previous);
  return same ? {} : { changed: next };
}

export function discardCwdFile(file: string | undefined): void {
  if (!file) return;
  const directory = trackingDirectories.get(file);
  trackingDirectories.delete(file);
  try { if (directory) rmSync(directory, { recursive: true, force: true }); else rmSync(file, { force: true }); } catch { }
}

export async function settleAuthorizedCwd(file: string | undefined, sessionId: string | undefined, runCwd: string,
  roots: () => readonly string[], authorize?: (path: string) => Promise<void>): Promise<CwdOutcome> {
  if (file && authorize) {
    try {
      const reported = readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim();
      if (reported && isDirectory(reported)) await authorize(realpathSync(reported));
    } catch { }
  }
  return settleCwd(file, sessionId, runCwd, roots());
}
