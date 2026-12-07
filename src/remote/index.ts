import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

export type RemoteErrorCode = "provider" | "non_installato" | "uscito" | "non_attendibile";

export class RemoteError extends Error {
  constructor(readonly code: RemoteErrorCode, readonly detail = "") { super(code + (detail ? ": " + detail : "")); }
}

export interface ProviderRemote {
  readonly provider: string;
  readonly command: string;
  readonly args: readonly string[];
}

export interface RemoteSession {
  readonly provider: string;
  url(): string | undefined;
  running(): boolean;
}

export function providerRemote(providerId: string | undefined, cwd: string, env: NodeJS.ProcessEnv = process.env): ProviderRemote | null {
  if (providerId !== "claude-code") return null;
  const command = env["TALOS_CLAUDE_BIN"]?.trim() || "claude";
  return { provider: "claude-code", command, args: ["remote-control", "--name", `Talos · ${basename(cwd) || cwd}`] };
}

export function claudeWorkspaceTrusted(cwd: string, env: NodeJS.ProcessEnv = process.env): boolean | undefined {
  const dir = env["CLAUDE_CONFIG_DIR"]?.trim();
  try {
    const config = JSON.parse(readFileSync(dir ? join(dir, ".claude.json") : join(homedir(), ".claude.json"), "utf8")) as
      { projects?: Record<string, { hasTrustDialogAccepted?: boolean }> };
    return config.projects?.[resolve(cwd)]?.hasTrustDialogAccepted === true;
  } catch { return undefined; }
}

const UNTRUSTED = /workspace not trusted/i;
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const URL_RE = /https:\/\/[^\s"'<>]+/;

let child: ChildProcess | null = null;
let active: RemoteSession | null = null;

export function sessioneRemota(): RemoteSession | null { return active?.running() ? active : null; }

export async function avviaRemoto(
  remote: ProviderRemote,
  cwd: string,
  env: NodeJS.ProcessEnv,
  onLine: (line: string) => void = () => {},
  onExit: (code: number | null) => void = () => {},
  onUntrusted?: () => void,
): Promise<RemoteSession> {
  const current = sessioneRemota();
  if (current) return current;
  if (remote.provider === "claude-code" && claudeWorkspaceTrusted(cwd, env) === false) throw new RemoteError("non_attendibile", cwd);
  let url: string | undefined;
  let alive = true;
  let untrusted = false;
  const proc = spawn(remote.command, [...remote.args], { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child = proc;
  const session: RemoteSession = { provider: remote.provider, url: () => url, running: () => alive };
  active = session;
  let pending = "";
  const read = (chunk: Buffer): void => {
    pending += chunk.toString("utf8");
    const lines = pending.split(/\r?\n|\r/);
    pending = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.replace(ANSI, "").trim();
      if (!line) continue;
      url ??= URL_RE.exec(line)?.[0];
      if (UNTRUSTED.test(line)) { untrusted = true; continue; }
      onLine(line);
    }
  };
  proc.stdout?.on("data", read);
  proc.stderr?.on("data", read);
  return new Promise<RemoteSession>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void): void => { if (!settled) { settled = true; fn(); } };
    proc.once("error", (error: NodeJS.ErrnoException) => {
      alive = false; child = null; active = null;
      done(() => reject(new RemoteError(error.code === "ENOENT" ? "non_installato" : "uscito", error.message)));
    });
    proc.once("exit", (code) => {
      alive = false;
      if (child === proc) { child = null; active = null; }
      done(() => reject(new RemoteError(untrusted ? "non_attendibile" : "uscito", untrusted ? cwd : code === null ? "" : String(code))));
      if (untrusted) onUntrusted?.(); else onExit(code);
    });
    proc.once("spawn", () => done(() => resolve(session)));
  });
}

export async function fermaRemoto(): Promise<boolean> {
  const proc = child;
  child = null;
  active = null;
  if (!proc || proc.exitCode !== null) return false;
  const exited = new Promise<void>(resolve => proc.once("exit", () => resolve()));
  proc.kill("SIGTERM");
  const timer = setTimeout(() => proc.kill("SIGKILL"), 3000);
  await exited;
  clearTimeout(timer);
  return true;
}
