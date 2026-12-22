import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { WindowsScriptOptions, WindowsScriptResult } from "./computer-wsl.js";

export const HOST_MARK = "\u0001TALOS-HOST ";

export const HOST_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$utf8 = New-Object System.Text.UTF8Encoding($false)
$reader = [Console]::In
$writer = [Console]::Out
$mark = [string][char]1 + 'TALOS-HOST '
$state = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
$runspace = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace($state)
$runspace.Open()
$writer.WriteLine($mark + '{"ready":true}')
$writer.Flush()
while ($true) {
  $line = $reader.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = 0; $ok = $true; $text = ''; $failure = ''
  $captured = New-Object System.IO.StringWriter
  $ps = $null
  try {
    $request = $line | ConvertFrom-Json
    $id = $request.id
    $script = $utf8.GetString([Convert]::FromBase64String([string]$request.s))
    $stdinText = $utf8.GetString([Convert]::FromBase64String([string]$request.i))
    [Console]::SetIn((New-Object System.IO.StringReader($stdinText)))
    [Console]::SetOut($captured)
    $ps = [System.Management.Automation.PowerShell]::Create()
    $ps.Runspace = $runspace
    [void]$ps.AddScript($script, $true)
    $items = $ps.Invoke()
    $parts = New-Object 'System.Collections.Generic.List[string]'
    $written = $captured.ToString()
    if ($written) { $parts.Add($written) }
    foreach ($item in $items) {
      if ($null -eq $item) { continue }
      if ($item.BaseObject -is [string]) { $parts.Add([string]$item.BaseObject) } else { $parts.Add(($item | Out-String -Width 4096).TrimEnd()) }
    }
    $text = $parts -join [Environment]::NewLine
    if ($ps.InvocationStateInfo.State -eq 'Failed') { $ok = $false; $failure = [string]$ps.InvocationStateInfo.Reason.Message }
  } catch {
    $ok = $false
    $inner = $_.Exception
    while ($null -ne $inner.InnerException) { $inner = $inner.InnerException }
    $failure = [string]$inner.Message
  } finally {
    [Console]::SetOut($writer)
    [Console]::SetIn($reader)
    if ($null -ne $ps) { $ps.Dispose() }
  }
  $response = [ordered]@{ id = $id; ok = $ok; o = [Convert]::ToBase64String($utf8.GetBytes([string]$text)); e = $failure }
  $writer.WriteLine($mark + (ConvertTo-Json -InputObject $response -Compress))
  $writer.Flush()
}
`;

export type HostSpawner = () => ChildProcessWithoutNullStreams;

interface Pending {
  readonly id: number;
  readonly settle: (result: WindowsScriptResult | undefined) => void;
}

export class WindowsScriptHost {
  private child: ChildProcessWithoutNullStreams | undefined;
  private ready: Promise<boolean> | undefined;
  private markReady: ((ready: boolean) => void) | undefined;
  private buffer = "";
  private pending: Pending | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private nextId = 1;
  private failures = 0;

  constructor(private readonly spawnHost: HostSpawner, private readonly startTimeoutMs = 45000) {}

  get alive(): boolean { return Boolean(this.child && this.child.exitCode === null && !this.child.killed); }

  warm(): Promise<boolean> { return this.start(); }

  run(script: string, options: WindowsScriptOptions = {}, signal?: AbortSignal): Promise<WindowsScriptResult | undefined> {
    const job = this.queue.then(() => this.execute(script, options, signal));
    this.queue = job.catch(() => undefined);
    return job;
  }

  close(): void {
    const child = this.child;
    this.reset();
    try { child?.kill(); } catch { }
  }

  private start(): Promise<boolean> {
    if (this.alive && this.ready) return this.ready;
    if (this.failures >= 3) return Promise.resolve(false);
    this.reset();
    let child: ChildProcessWithoutNullStreams;
    try { child = this.spawnHost(); } catch { this.failures++; return Promise.resolve(false); }
    this.child = child;
    const ready = new Promise<boolean>(resolve => { this.markReady = resolve; });
    this.ready = ready;
    const timer = setTimeout(() => { if (this.child === child) { this.failures++; this.close(); } }, this.startTimeoutMs);
    void ready.then(() => clearTimeout(timer));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { if (this.child === child) this.consume(chunk); });
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => {});
    child.on("error", () => { if (this.child === child) { this.failures++; this.reset(); } });
    child.on("exit", () => { if (this.child !== child) return; if (this.markReady) this.failures++; this.reset(); });
    child.unref();
    for (const stream of [child.stdout, child.stderr, child.stdin] as unknown as { unref?: () => void }[]) stream.unref?.();
    return ready;
  }

  private reset(): void {
    this.child = undefined;
    this.ready = undefined;
    this.buffer = "";
    this.markReady?.(false);
    this.markReady = undefined;
    const pending = this.pending;
    this.pending = undefined;
    pending?.settle({ ok: false, error: "Host PowerShell Windows terminato durante il comando." });
  }

  private consume(chunk: string): void {
    this.buffer += chunk;
    let index: number;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, "");
      this.buffer = this.buffer.slice(index + 1);
      const at = line.indexOf(HOST_MARK);
      if (at < 0) continue;
      let message: Record<string, unknown>;
      try { message = JSON.parse(line.slice(at + HOST_MARK.length)) as Record<string, unknown>; } catch { continue; }
      if (message["ready"] === true) { this.failures = 0; this.markReady?.(true); this.markReady = undefined; continue; }
      const pending = this.pending;
      if (!pending || message["id"] !== pending.id) continue;
      this.pending = undefined;
      const output = Buffer.from(String(message["o"] ?? ""), "base64").toString("utf8").replace(/^\uFEFF/, "").trim();
      pending.settle(message["ok"] === true ? { ok: true, output } : { ok: false, error: String(message["e"] || "Comando Windows non riuscito.").trim() });
    }
  }

  private async execute(script: string, options: WindowsScriptOptions, signal?: AbortSignal): Promise<WindowsScriptResult | undefined> {
    if (signal?.aborted) return { ok: false, error: "Computer Use interrotto." };
    if (!await this.start()) return undefined;
    const child = this.child;
    if (!child) return undefined;
    const id = this.nextId++;
    const maxOutput = Math.max(24000, Math.min(16 * 1024 * 1024, options.maxOutput ?? 256000));
    return new Promise<WindowsScriptResult>(resolve => {
      let done = false;
      const finish = (result: WindowsScriptResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        resolve(result.ok && (result.output ?? "").length > maxOutput ? { ok: false, error: "Risposta Windows oltre il limite" } : result);
      };
      const stop = (message: string) => {
        if (this.pending?.id === id) this.pending = undefined;
        finish({ ok: false, error: message });
        if (this.child === child) this.close();
      };
      const abort = () => stop("Computer Use interrotto.");
      const timer = setTimeout(() => stop("Computer Use: timeout del controllo Windows via WSL."), Math.max(100, Math.min(60000, options.timeoutMs ?? 15000)));
      signal?.addEventListener("abort", abort, { once: true });
      this.pending = { id, settle: result => finish(result ?? { ok: false, error: "Host PowerShell Windows non disponibile." }) };
      const input = options.input == null ? "" : String(options.input);
      child.stdin.write(JSON.stringify({ id, s: Buffer.from(script, "utf8").toString("base64"), i: Buffer.from(input, "utf8").toString("base64") }) + "\n");
    });
  }
}

const hosts = new Map<string, WindowsScriptHost>();

export function hostEnabled(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|false|off|no)$/i.test((env["TALOS_COMPUTER_HOST"] ?? "").trim());
}

export function sharedWindowsHost(executable: string, env: NodeJS.ProcessEnv): WindowsScriptHost {
  const existing = hosts.get(executable);
  if (existing) return existing;
  const host = new WindowsScriptHost(() => spawn(executable, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand",
    Buffer.from(HOST_SCRIPT, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env }));
  hosts.set(executable, host);
  if (hosts.size === 1) process.once("exit", () => { for (const item of hosts.values()) item.close(); });
  return host;
}
