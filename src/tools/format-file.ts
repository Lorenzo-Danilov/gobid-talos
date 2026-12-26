import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { terminateChildProcess } from "../core/background.js";
import { readConfigObject } from "../core/config-storage.js";
import { globalConfigPath } from "../core/global-config-file.js";
import { prepareSandboxProcess } from "../core/sandbox-network.js";
import { safeMode } from "../core/safe-mode.js";
import type { ToolContext } from "../core/types.js";
import { capMemory, commandMemoryMb } from "./memory-cap.js";
import { shellEnvironment } from "./shell-env.js";
import { quoteArguments } from "./shell-walk.js";
import { authorizeShellText } from "./terminal-permission.js";
import { unattendedEnvironment } from "./unattended-env.js";

const TIMEOUT_MS = 30_000;
const MAX_ERROR = 300;
const PLAIN_WORD = /^[\w@%+:,./-]+$/;
const postponed = new AsyncLocalStorage<boolean>();
const refused = new Set<string>();

export interface FormattedFile { readonly note: string; readonly text?: string }

export function postponeFormatting<T>(postpone: boolean, run: () => Promise<T>): Promise<T> { return postponed.run(postpone, run); }

export function formatterFor(file: string, env: NodeJS.ProcessEnv): readonly string[] | undefined {
  const path = globalConfigPath(env), extension = extname(file).slice(1).toLowerCase(), name = basename(file).toLowerCase();
  let saved: unknown;
  if (safeMode(env)) return undefined;
  try { saved = path === null ? undefined : readConfigObject(path)["formatters"]; } catch { return undefined; }
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return undefined;
  for (const [names, command] of Object.entries(saved)) {
    if (!names.split(",").map(item => item.trim().toLowerCase().replace(/^\*?\./, "")).some(item => item && (item === extension || item === name))) continue;
    const words = typeof command === "string" ? command.trim().split(/\s+/) : command;
    return Array.isArray(words) && words.length && words.every(word => typeof word === "string" && word && !/[\x00\n]/.test(word)) ? words as string[] : undefined;
  }
  return undefined;
}

async function runFormatter(argv: readonly string[], ctx: ToolContext): Promise<string | undefined> {
  const env = ctx.env ?? process.env, sandbox = await prepareSandboxProcess(argv[0]!, argv.slice(1), ctx);
  try {
    const launch = await capMemory(sandbox.command, sandbox.args, { mb: commandMemoryMb(env), env: sandbox.env ?? process.env, sessionId: ctx.sessionId });
    return await new Promise(resolve => {
      const group = process.platform !== "win32";
      let said = "", late = false;
      const child = spawn(launch.command, [...launch.args], { cwd: ctx.cwd, env: unattendedEnvironment(shellEnvironment(sandbox.env)), windowsHide: true, detached: group, stdio: ["ignore", "pipe", "pipe", ...sandbox.extraFds] });
      const stop = () => { if (group && child.pid) try { process.kill(-child.pid, "SIGKILL"); return; } catch { } terminateChildProcess(child); };
      const timer = setTimeout(() => { late = true; stop(); }, TIMEOUT_MS);
      const end = (problem?: string) => { clearTimeout(timer); ctx.signal.removeEventListener("abort", stop); resolve(problem); };
      for (const stream of [child.stderr, child.stdout]) stream!.setEncoding("utf8").on("data", (chunk: string) => { if (said.length < 4_000) said += chunk; });
      child.on("error", error => end((error as NodeJS.ErrnoException).code === "ENOENT" ? `${argv[0]} non trovato` : error.message));
      child.on("close", code => end(late ? `oltre ${TIMEOUT_MS / 1000} s` : code === 0 ? undefined : said.trim().split("\n")[0]?.slice(0, MAX_ERROR) || `uscita ${code}`));
      ctx.signal.addEventListener("abort", stop, { once: true });
      if (ctx.signal.aborted) stop();
    });
  } finally { sandbox.cleanup(); }
}

export async function formatWritten(file: string, ctx: ToolContext): Promise<FormattedFile> {
  const formatter = postponed.getStore() ? undefined : formatterFor(file, ctx.env ?? process.env);
  if (!formatter) return { note: "" };
  const argv = formatter.includes("{file}") ? formatter.map(word => word === "{file}" ? file : word) : [...formatter, file];
  const command = argv.map(word => PLAIN_WORD.test(word) ? word : quoteArguments([word])).join(" "), memory = `${ctx.sessionId ?? ""}\0${formatter.join("\0")}`, program = basename(formatter[0]!);
  if (refused.has(memory)) return { note: "" };
  try {
    const written = await readFile(file);
    const refusal = await authorizeShellText({ commands: [command], detail: command, cwd: ctx.cwd, kind: "posix" }, ctx);
    if (refusal) { refused.add(memory); return { note: `\n[file scritto ma non formattato: ${refusal}]` }; }
    const problem = await runFormatter(argv, ctx), after = await readFile(file).catch(() => undefined);
    if (!after || !after.length && written.length) {
      await writeFile(file, written);
      return { note: `\n[${program} ha svuotato il file: rimesso il contenuto scritto]` };
    }
    const changed = !after.equals(written), failed = problem ? `\n[file scritto, ma ${program} non ha finito: ${problem}]` : "";
    return { note: failed + (changed ? `\n[formattato con ${program}: il file su disco e' diverso da quello scritto, rileggilo prima di altre modifiche]` : ""), ...(changed ? { text: after.toString("utf8") } : {}) };
  } catch (error) {
    if (/negata da una regola/.test((error as Error).message)) refused.add(memory);
    return { note: `\n[file scritto ma non formattato: ${(error as Error).message.slice(0, MAX_ERROR)}]` };
  }
}
