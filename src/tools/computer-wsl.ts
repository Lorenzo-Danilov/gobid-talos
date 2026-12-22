import {spawn} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {delimiter, join, isAbsolute, posix} from "node:path";
import {CAPTURE_SCRIPT, powerShellErrorText} from "./computer-capture.js";
import {hostEnabled, sharedWindowsHost} from "./computer-host.js";

export interface WindowsScriptOptions {readonly input?: unknown; readonly timeoutMs?: number; readonly maxOutput?: number}
export interface WindowsScriptResult {readonly ok: boolean; readonly output?: string; readonly error?: string}
export type WindowsScriptRunner = (script: string, options?: WindowsScriptOptions) => Promise<WindowsScriptResult>;
export function isWsl(env: NodeJS.ProcessEnv, platform: string = process.platform): boolean {
  return platform === "linux" && Boolean(env["WSL_DISTRO_NAME"] || env["WSL_INTEROP"]);
}
export function windowsPathFromWsl(value: string, env: NodeJS.ProcessEnv): string {
  if (!value.startsWith("/")) return value;
  if (/[\x00-\x1f]/.test(value)) throw new Error("Percorso WSL non valido");
  const normalized = posix.normalize(value), mounted = /^\/mnt\/([a-z])(?:\/|$)/i.exec(normalized);
  if (mounted) return mounted[1]!.toUpperCase() + ":\\" + normalized.slice(mounted[0].length).replace(/\//g, "\\");
  const distro = env["WSL_DISTRO_NAME"];
  if (!distro || /[\\/\x00-\x1f]/.test(distro)) throw new Error("WSL_DISTRO_NAME necessario per aprire un percorso Linux in Esplora file");
  return "\\\\wsl.localhost\\" + distro + normalized.replace(/\//g, "\\");
}
export function wslPowerShellPath(env: NodeJS.ProcessEnv): string | undefined {
  const configured = env["TALOS_WINDOWS_POWERSHELL"];
  if (configured) return isAbsolute(configured) && existsSync(configured) ? configured : undefined;
  for (const path of [...(env["PATH"] ?? "").split(delimiter).filter(Boolean).map(dir => join(dir, "powershell.exe")),
    "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe", "/mnt/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe"])
    if (existsSync(path)) return path;
  return undefined;
}
export function wslComputerStatus(env: NodeJS.ProcessEnv): Record<string, unknown> {
  let interop = true;
  try {interop = !readFileSync("/proc/sys/fs/binfmt_misc/WSLInterop", "utf8").startsWith("disabled");} catch {interop = false;}
  const executable = wslPowerShellPath(env);
  return {platform: "linux", environment: "wsl", backend: "Windows UI Automation via WSL interop", windowsDesktopControl: true,
    availableSession: Boolean(executable) && interop, interopEnabled: interop, powershellAvailable: Boolean(executable), consentRequired: true, desktopSession: "not-probed-until-consent",
    prerequisites: ["WSL interop attivo", "Windows PowerShell accessibile", "Sessione desktop Windows interattiva"],
    limitations: "Non controlla desktop remoti, schermate UAC protette o sessioni Windows bloccate. Il consenso desktop resta obbligatorio; Wayland/WSLg non è il backend di controllo."};
}
export const WSL_POWERSHELL_LAUNCHER = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
[Console]::SetIn((New-Object System.IO.StringReader([string]$p.input)))
& ([scriptblock]::Create([string]$p.script))
`;
export async function runWslPowerShell(script: string, options: WindowsScriptOptions = {}, signal?: AbortSignal, env: NodeJS.ProcessEnv = process.env): Promise<WindowsScriptResult> {
  const executable = wslPowerShellPath(env);
  if (executable && hostEnabled(env) && !signal?.aborted && Buffer.byteLength(script, "utf8") <= 1_000_000) {
    const hosted = await sharedWindowsHost(executable, env).run(script, options, signal);
    if (hosted) return hosted.ok ? hosted : {ok: false, error: powerShellErrorText(hosted.error ?? "") || "Comando Windows non riuscito."};
  }
  return runWslPowerShellOnce(script, options, signal, env);
}
export function prewarmWslHost(env: NodeJS.ProcessEnv = process.env): void {
  const executable = wslPowerShellPath(env);
  if (executable && hostEnabled(env)) void sharedWindowsHost(executable, env).warm();
}
export function runWslPowerShellOnce(script: string, options: WindowsScriptOptions = {}, signal?: AbortSignal, env: NodeJS.ProcessEnv = process.env): Promise<WindowsScriptResult> {
  if (signal?.aborted) return Promise.resolve({ok: false, error: "Computer Use interrotto."});
  const executable = wslPowerShellPath(env);
  if (!executable) return Promise.resolve({ok: false, error: "WSL: PowerShell Windows non trovato. Abilita interop e verifica il mount Windows o TALOS_WINDOWS_POWERSHELL."});
  if (Buffer.byteLength(script, "utf8") > 1_000_000) return Promise.resolve({ok: false, error: "Script Windows oltre il limite"});
  const input = options.input == null ? "" : String(options.input);
  if (Buffer.byteLength(input, "utf8") > 2_000_000) return Promise.resolve({ok: false, error: "Payload Windows oltre il limite"});
  return new Promise(resolve => {
    const child = spawn(executable, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WSL_POWERSHELL_LAUNCHER, "utf16le").toString("base64")],
      {windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env});
    let settled = false, bytes = 0, error = "";
    let stopping: string | undefined;
    const chunks: Buffer[] = [];
    const maxOutput = Math.max(24000, Math.min(16 * 1024 * 1024, options.maxOutput ?? 256000));
    const finish = (result: WindowsScriptResult) => {
      if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", abort); resolve(result);
    };
    const stop = (message: string) => {if (!stopping) {stopping = message; child.kill();}};
    const abort = () => stop("Computer Use interrotto.");
    const timer = setTimeout(() => stop("Computer Use: timeout del controllo Windows via WSL."), Math.max(100, Math.min(60000, options.timeoutMs ?? 15000)));
    signal?.addEventListener("abort", abort, {once: true});
    child.stdout.on("data", (chunk: Buffer) => {bytes += chunk.length; if (bytes > maxOutput) stop("Risposta Windows oltre il limite"); else if (!settled) chunks.push(chunk);});
    child.stderr.on("data", (chunk: Buffer) => {error = (error + chunk.toString("utf8")).slice(-2000);});
    child.on("error", err => finish({ok: false, error: "WSL: impossibile avviare PowerShell Windows: " + err.message}));
    child.on("close", code => finish(stopping ? {ok: false, error: stopping} : code === 0 ? {ok: true, output: Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "").trim()}
      : {ok: false, error: powerShellErrorText(error) || `PowerShell Windows terminato con codice ${code}; controlla WSL interop e la sessione Windows.`}));
    child.stdin.on("error", () => {});
    if (signal?.aborted) {abort(); return;}
    child.stdin.end(JSON.stringify({script, input}));
  });
}
export async function captureWslDesktop(input: Record<string, unknown>, signal: AbortSignal | undefined, env: NodeJS.ProcessEnv): Promise<Record<string, unknown>> {
  const result = await runWslPowerShell(CAPTURE_SCRIPT, {input: JSON.stringify(input), timeoutMs: 20000, maxOutput: 12 * 1024 * 1024}, signal, env);
  if (!result.ok) throw new Error(result.error);
  try {
    const payload = JSON.parse(result.output ?? "") as Record<string, unknown>;
    if (typeof payload["data"] !== "string" || !Number.isInteger(payload["width"]) || !Number.isInteger(payload["height"])) throw new Error("invalid");
    return payload;
  } catch {throw new Error("Risposta cattura Windows via WSL non valida");}
}
