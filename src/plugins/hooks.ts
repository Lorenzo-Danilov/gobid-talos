import { assertHookAddress } from "../core/managed-policy.js";
import { hookEnvironmentFile } from "../hooks/environment.js";
import { spawn } from "node:child_process";
import { terminateChildProcess } from "../core/background.js";
import type { EventOutcome } from "../extensions/types.js";
import type { PluginHook } from "./manifest.js";
import { hookOutcome } from "../hooks/output.js";
import { untrustedPromptText } from "../core/host-markers.js";
import { boundedResponseText } from "../core/bounded-response.js";
import { invokeMcpHook } from "../hooks/tool-context.js";

export function expandPluginValue(text: string, root: string, data: string, options: Readonly<Record<string, string>>): string {
  return text.replace(/\$\{(CLAUDE_PLUGIN_ROOT|PLUGIN_ROOT|CLAUDE_PLUGIN_DATA|PLUGIN_DATA|user_config\.[A-Za-z0-9_]+)\}/g, (_, key: string) => {
    if (key.endsWith("ROOT")) return root;
    if (key.endsWith("DATA")) return data;
    const value = options[key.slice(12)];
    if (value === undefined) throw new Error("Configura prima le opzioni richieste dal plugin.");
    return value;
  });
}
export function promptPluginOptions(fields: Record<string, unknown>, options: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(options).map(([key, value]) => [key,
    fields[key] && typeof fields[key] === "object" && ((fields[key] as Record<string, unknown>)["sensitive"] === true || (fields[key] as Record<string, unknown>)["secret"] === true)
      ? `[sensitive option ${key}: available only to authorized plugin processes]` : value]));
}
export interface HookExecutionReport { readonly ok: boolean; readonly blocked: boolean; readonly timeout: boolean; readonly exitCode?: number }
export interface HookEvaluationOptions {
  readonly root: string; readonly data: string; readonly cwd: string; readonly env: NodeJS.ProcessEnv;
  readonly options: Record<string, string>; readonly signal?: AbortSignal;
  readonly evaluate?: (hook: PluginHook, payload: unknown, signal: AbortSignal) => Promise<unknown>;
  readonly onComplete?: (report: HookExecutionReport) => void;
  readonly onAsyncResult?: (outcome: EventOutcome | void) => void;
}
export { hookFailureBlocks } from "../hooks/failure-policy.js";
import { hookFailureBlocks, hookExitTwo } from "../hooks/failure-policy.js";
async function runCommandHook(hook: PluginHook, payload: unknown, opts: HookEvaluationOptions): Promise<EventOutcome | void> {
  if (/\$\{user_config\./.test(hook.command)) throw new Error("user_config nei comandi shell non è supportato: usa env o exec-form args.");
  opts.signal?.throwIfAborted();
  return new Promise(resolve => {
    const env = { ...opts.env, ...Object.fromEntries(Object.entries(opts.options).map(([key, value]) => [`CLAUDE_PLUGIN_OPTION_${key.toUpperCase()}`, value])),
      CLAUDE_PROJECT_DIR: opts.cwd, TALOS_PROJECT_DIR: opts.cwd, CLAUDE_PLUGIN_ROOT: opts.root, PLUGIN_ROOT: opts.root, CLAUDE_PLUGIN_DATA: opts.data, PLUGIN_DATA: opts.data };
    const expandExec = (text: string) => expandPluginValue(text, opts.root, opts.data, opts.options).replace(/\$\{(?:CLAUDE_PROJECT_DIR|TALOS_PROJECT_DIR)\}/g, () => opts.cwd);
    const exec = hook.args !== undefined, powershell = hook.shell === "powershell";
    const session = payload && typeof payload === "object" ? (payload as Record<string, unknown>)["session_id"] : undefined;
    if (["SessionStart", "Setup", "CwdChanged", "FileChanged"].includes(hook.event) && !powershell && process.platform !== "win32") {
      const file = hookEnvironmentFile(opts.env, session, true, ["CwdChanged", "FileChanged"].includes(hook.event) ? "cwd" : "session"); if (file) (env as NodeJS.ProcessEnv)["CLAUDE_ENV_FILE"] = file;
    } else delete (env as NodeJS.ProcessEnv)["CLAUDE_ENV_FILE"];
    const child = spawn(exec ? expandExec(hook.command) : powershell ? process.platform === "win32" ? "powershell.exe" : "pwsh" : process.platform === "win32" ? "cmd.exe" : "sh",
      exec ? hook.args!.map(expandExec) : powershell ? ["-NoProfile", "-NonInteractive", "-Command", hook.command] : process.platform === "win32" ? ["/d", "/s", "/c", hook.command] : ["-c", hook.command],
      { cwd: opts.cwd, env, shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: "pipe" });
    let stdout = "", stderr = "", settled = false, timedOut = false;
    const stop = () => terminateChildProcess(child, process.platform !== "win32");
    const finish = (outcome?: EventOutcome, ok = true, exitCode?: number) => {
      if (settled) return; settled = true; clearTimeout(timer); opts.signal?.removeEventListener("abort", onAbort);
      try { opts.onComplete?.({ ok, blocked: outcome?.block === true, timeout: timedOut, ...(exitCode !== undefined ? { exitCode } : {}) }); } catch {}
      resolve(outcome);
    };
    const fail = (reason = "Hook non riuscito o scaduto.", exitCode?: number) => finish(hookFailureBlocks(hook) ? { block: true, reason } : undefined, false, exitCode);
    const onAbort = () => { stop(); fail(); };
    const timer = hook.async && !hook.asyncRewake ? undefined : setTimeout(() => { timedOut = true; stop(); fail(); }, hook.timeout * 1000);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => { stdout = (stdout + chunk.toString()).slice(-64000); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-16000); });
    child.stdin.on("error", () => {}); child.once("error", () => fail());
    child.once("close", code => {
      if (code === 2) { finish(hookExitTwo(hook, stderr, stdout), true, code); return; }
      if (code === 127) { fail(`Hook ${hook.event}: comando non trovato (uscita 127), il suo controllo potrebbe non essere stato eseguito. Verifica il percorso del comando.${stderr.trim() ? " " + stderr.trim().slice(0, 300) : ""}`, code); return; }
      if (code !== 0) { fail(undefined, code ?? undefined); return; }
      if (!stdout.trim()) { finish(); return; }
      if (hook.event === "WorktreeRemove" && !/^[\s]*[\[{]/.test(stdout)) { finish(); return; }
      if (hook.event === "WorktreeCreate" && !/^[\s]*[\[{]/.test(stdout)) {
        const path = stdout.trim();
        if (/[\x00-\x1f\x7f]/.test(path)) { fail(); return; }
        finish({ worktreePath: path }); return;
      }
      if (!/^[\s]*[\[{]/.test(stdout) && ["SessionStart", "UserPromptSubmit"].includes(hook.event)) { finish({ systemAppend: untrustedPromptText(stdout.trim()) }); return; }
      try { const value: unknown = JSON.parse(stdout); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Output hook non valido"); finish(hookOutcome(value, hook.event)); }
      catch { fail(); }
    });
    child.stdin.end(JSON.stringify(payload));
    if (opts.signal?.aborted) onAbort();
  });
}
export async function runPluginHook(hook: PluginHook, payload: unknown, opts: HookEvaluationOptions): Promise<EventOutcome | void> {
  const run = async (): Promise<EventOutcome | void> => {
    if (!hook.type || hook.type === "command") return runCommandHook(hook, payload, opts);
    const signal = AbortSignal.any([AbortSignal.timeout(hook.timeout * 1000), ...(opts.signal ? [opts.signal] : [])]);
    try {
      let value: unknown;
      if (hook.type === "mcp_tool") {
        const text = await invokeMcpHook(hook, payload, signal);
        try { value = text.trim() ? JSON.parse(text) : {}; } catch { value = { additionalContext: text.slice(0, 64000) }; }
      } else if (hook.type === "http") {
        const expand = (text: string) => expandPluginValue(text, opts.root, opts.data, opts.options).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, key: string) => {
          const value = opts.env[key]; if (value === undefined) throw new Error("Variabile hook mancante"); return value;
        });
        const headers = Object.fromEntries(Object.entries(hook.headers ?? {}).map(([key, value]) => [key, expand(value)]));
        const address = expand(hook.url!); assertHookAddress(opts.env, address);
        const response = await fetch(address, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(payload), redirect: "error", signal });
        if (!response.ok) { await response.body?.cancel(); throw new Error(`Hook HTTP ${response.status}`); }
        const text = await boundedResponseText(response, 64000);
        value = text.trim() ? JSON.parse(text) : {};
      } else {
        if (!opts.evaluate) throw new Error("Host di valutazione hook non disponibile");
        value = await opts.evaluate(hook, payload, signal);
      }
      const outcome = hookOutcome(value, hook.event); opts.onComplete?.({ ok: true, blocked: outcome?.block === true, timeout: false }); return outcome;
    } catch {
      opts.onComplete?.({ ok: false, blocked: hookFailureBlocks(hook), timeout: signal.aborted });
      return hookFailureBlocks(hook) ? { block: true, reason: "Hook non riuscito o scaduto: azione non eseguita." } : undefined;
    }
  };
  if (hook.async || hook.asyncRewake) { void run().then(outcome => { opts.onAsyncResult?.(outcome); }).catch(() => {}); return; }
  return run();
}
