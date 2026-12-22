import {windowsPathFromWsl, isWsl, captureWslDesktop, prewarmWslHost, runWslPowerShell, wslComputerStatus, type WindowsScriptRunner} from "./computer-wsl.js";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { isAbsolute } from "node:path";
import type { Tool, ToolContext } from "../core/types.js";
import type { ToolRegistry } from "./registry.js";
import { COMPUTER_USE_CONSENT } from "./capabilities.js";
import { captureComputerDesktop } from "./computer-capture.js";
import { normalizeMcpToolResult } from "../mcp/protocol.js";
import { posixComputerTools, type DesktopRunner } from "./computer-posix.js";
import { nativeRuntime } from "../distribution/native-runtime.js";
import { ProjectVault, maskVault } from "../core/project-vault.js";
import { expandVaultFill, fillVaultTemplate, vaultFieldSpec, withVaultSchema, type VaultFieldSpec } from "./computer-vault.js";
import { sharedComputerOverlay, type ComputerOverlay, type OverlayCall } from "./computer-overlay.js";

export interface ComputerUseModule {
  withPowerShellRunner?: (runner: WindowsScriptRunner, work: () => Promise<unknown>) => Promise<unknown>;
  computerUseTools(options: Record<string, unknown>): readonly Tool[];
}

const require = createRequire(import.meta.url);
const SECRET_INPUT = Symbol.for("talos.computer-use.secret");

interface SecretBinding { readonly input: Record<string, unknown>; readonly names: readonly string[]; readonly values: readonly string[] }

async function bindVaultSecrets(name: string, original: Record<string, unknown>, ctx: ToolContext): Promise<SecretBinding | string> {
  let input = original;
  const wanted: { item: Record<string, unknown>; spec: VaultFieldSpec }[] = [];
  try {
    if (name === "computer_batch") input = expandVaultFill(original);
    const steps = name === "computer_batch" && Array.isArray(input["steps"]) ? input["steps"] as Record<string, unknown>[] : undefined;
    const holders = name === "computer_fill" || name === "computer_type" ? [input] : steps ?? [];
    for (const item of holders) {
      const spec = item && typeof item === "object" ? vaultFieldSpec(item) : undefined;
      if (spec) wanted.push({ item, spec });
    }
  } catch (error) { return error instanceof Error ? error.message : String(error); }
  if (!wanted.length) return { input, names: [], values: [] };
  if (wanted.some(({ item }) => typeof item["text"] === "string" && item["text"] !== "")) return "Usa vault_secret o vault_text oppure text, non insieme.";
  const names = [...new Set(wanted.flatMap(({ spec }) => spec.kind === "name" ? [spec.name] : spec.names))];
  let values: Record<string, string>;
  try { values = new ProjectVault(ctx.cwd, ctx.env ?? process.env).resolve(Object.fromEntries(names.map((value) => [value, value]))); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
  const typed = wanted.map(({ spec }) => spec.kind === "name" ? values[spec.name]! : fillVaultTemplate(spec.template, values));
  const fields = wanted.map(({ item, spec }) => `${spec.kind === "name" ? spec.name : spec.names.join("+")} → campo ${String(item["target_id"] ?? "?")}`).join(", ");
  if (ctx.signal.aborted || !await ctx.confirm("computer_use_secret", `Digita nei campi della finestra collegata i valori del vault (${fields}). I valori non compaiono in chat, nei log o negli appunti.`, ctx.signal)) {
    return "Uso del valore del vault non autorizzato dall'utente.";
  }
  const bound = new Map(wanted.map(({ item }, index) => {
    const { vault_secret: _name, vault_text: _template, ...rest } = item;
    return [item, Object.assign(rest, { [SECRET_INPUT]: typed[index] })] as const;
  }));
  const bind = (item: Record<string, unknown>) => bound.get(item) ?? item;
  const result = name === "computer_batch" ? { ...input, steps: (input["steps"] as Record<string, unknown>[]).map(bind) } : bind(input);
  return { input: result, names, values: [...new Set([...Object.values(values), ...typed])] };
}
const CONSENT = COMPUTER_USE_CONSENT;
const unavailable = (output: string) => ({ output, isError: true });

export function registerComputerUse(
  registry: ToolRegistry,
  env: NodeJS.ProcessEnv,
  options: { platform?: string; load?: (path: string) => ComputerUseModule;
    capture?: typeof captureComputerDesktop; runDesktop?: DesktopRunner; runWindows?: typeof runWslPowerShell; overlay?: ComputerOverlay } = {},
): readonly string[] {
  if (env["TALOS_COMPUTER_USE"] === "0") return [];
  const override = env["TALOS_COMPUTER_USE_MODULE"]?.trim();
  const platform = options.platform ?? process.platform;
  if (!["win32", "darwin", "linux"].includes(platform)) return [];
  const wsl = isWsl(env, platform) && env["TALOS_COMPUTER_BACKEND"] !== "linux";
  const windows = platform === "win32" || wsl;
  if (override && !windows) throw new Error("Override Computer Use disponibile solo su Windows/WSL; macOS/Linux usano il backend POSIX incorporato.");
  const path = override ?? fileURLToPath(new URL("../vendor/computer-use/computer-tools.js", import.meta.url));
  if (!isAbsolute(path)) throw new Error("TALOS_COMPUTER_USE_MODULE deve essere un percorso assoluto a computer-tools.js compatibile Windows/WSL.");
  const module: ComputerUseModule = windows
    ? (!override && !options.load && nativeRuntime() ? nativeRuntime()!.computerUse as ComputerUseModule : (options.load ?? ((file) => require(file) as ComputerUseModule))(path))
    : { computerUseTools: () => posixComputerTools(platform as "darwin" | "linux", env, options.runDesktop) };
  if (typeof module.computerUseTools !== "function") throw new Error("Modulo Computer Use incompatibile: manca computerUseTools.");
  if (wsl && typeof module.withPowerShellRunner !== "function") throw new Error("Modulo Computer Use senza trasporto Windows/WSL");
  if (wsl && !options.runWindows && env["TALOS_COMPUTER_USE_CONSENT"] === "session") prewarmWslHost(env);
  const capture = options.capture ?? (wsl ? (input: Record<string, unknown>, signal?: AbortSignal) => captureWslDesktop(input, signal, env) : captureComputerDesktop);
  const excluded = new Set((env["TALOS_EXCLUDE_TOOLS"] ?? "").split(",").map((name) => name.trim()));
  type SessionState = { tools: readonly Tool[]; approved: boolean; signal?: AbortSignal; call?: OverlayCall };
  const sessions = new Map<string, SessionState>();
  let tail: Promise<unknown> = Promise.resolve();
  // The cursor and keys overlay (Gobid Dive): fed by the module's state events, read against the call being run.
  const overlay = options.overlay ?? (windows ? sharedComputerOverlay(env, platform) : undefined);
  const createSession = () => {
    const state: SessionState = { tools: [], approved: false };
    state.tools = module.computerUseTools({
      captureDesktop: (input: Record<string, unknown>) => capture(input, state.signal),
      racStrictMode: false,
      ...(overlay ? { onStateEvent: (event: Record<string, unknown>) => overlay.show(event, state.call) } : {}),
    });
    return state;
  };
  const definitions: readonly Tool[] = [...createSession().tools, ...(wsl ? [{name: "computer_status", description: "Diagnostica del controllo desktop Windows da WSL, senza accesso allo schermo o consenso.", schema: {type: "object", properties: {}}, handler: async () => ({output: JSON.stringify(wslComputerStatus(env))})} satisfies Tool] : [])];
  if (!definitions.length) throw new Error("Modulo Computer Use senza strumenti.");
  const names: string[] = [];
  for (const tool of definitions) {
    if (!/^computer_[a-z_]+$/.test(tool.name) || typeof tool.handler !== "function") {
      throw new Error("Definizione Computer Use incompatibile.");
    }
    if (/^computer_(control|control_reset|reactive_goal|reactive_status)$/.test(tool.name)) continue;
    if (excluded.has(tool.name) || registry.get(tool.name)) continue;
    registry.register({ ...withVaultSchema(tool), execution: "serial", handler: async (input, ctx) => {
      const run = async () => {
        if (ctx.signal.aborted) return unavailable("Computer Use interrotto.");
        if (ctx.executionTarget && ctx.executionTarget.kind !== "local") {
          return unavailable("Computer Use non controlla il desktop locale da un target remoto.");
        }
        if (tool.name === "computer_status" && platform !== "win32") {
          return normalizeMcpToolResult(await tool.handler(input, ctx));
        }
        const key = ctx.sessionId ?? "standalone";
        const state = sessions.get(key) ?? createSession();
        sessions.delete(key);
        sessions.set(key, state);
        if (sessions.size > 8) sessions.delete(sessions.keys().next().value!);
        if (!state.approved) {
          state.approved = env["TALOS_COMPUTER_USE_CONSENT"] === "session"
            || await ctx.ask?.("Computer Use può leggere lo schermo e controllare mouse/tastiera per questa sessione. Autorizzi?",
              [CONSENT, "Nega"]) === CONSENT;
        }
        if (ctx.signal.aborted) return unavailable("Computer Use interrotto.");
        if (!state.approved) return unavailable("Consenso desktop negato o assente. In modalità non interattiva serve TALOS_COMPUTER_USE_CONSENT=session; --yolo non basta.");
        state.signal = ctx.signal;
        const actual = state.tools.find((item) => item.name === tool.name);
        if (!actual) return unavailable(`Tool Computer Use non disponibile: ${tool.name}`);
        const context: ToolContext = { ...ctx, confirm: async (action, detail) =>
          !ctx.signal.aborted && (action === "computer_use" ? state.approved : ctx.confirm(action, detail)) };
        const secrets = await bindVaultSecrets(tool.name, input, ctx);
        if (typeof secrets === "string") return unavailable(JSON.stringify({ ok: false, status: "error", code: "VAULT_SECRET", error: secrets,
          nextActions: ["vault_list per i nomi disponibili", "vault_request per aggiungere il valore"] }));
        try {
          let nativeFailure: string | undefined;
          const callInput = secrets.input;
          state.call = { name: tool.name, input: callInput };
          const invoke = async () => actual.handler(wsl && tool.name === "computer_open_path" && typeof callInput["path"] === "string"
            ? {...callInput, path: windowsPathFromWsl(callInput["path"], env)} : callInput, context);
          const result = normalizeMcpToolResult(await (wsl
            ? module.withPowerShellRunner!(async (script, settings) => {
              try {
                const response = await (options.runWindows ?? runWslPowerShell)(script, settings, ctx.signal, env);
                if (!response.ok) nativeFailure ??= response.error || "Controllo Windows via WSL non riuscito";
                return response;
              } catch (error) {
                nativeFailure ??= error instanceof Error ? error.message : String(error);
                return {ok: false, error: nativeFailure};
              }
            }, invoke)
            : invoke()));
          const mask = (value: string) => secrets.values.length ? maskVault(value, secrets.values) : value;
          if (nativeFailure) return unavailable(mask(nativeFailure));
          const safe = secrets.values.length ? normalizeMcpToolResult(JSON.parse(mask(JSON.stringify(result)))) : result;
          const text = safe.content.find((part) => part.type === "text");
          let payload = safe.structuredContent;
          if (!payload && text?.type === "text") {
            try { payload = JSON.parse(text.text) as Record<string, unknown>; } catch { }
          }
          return payload?.["ok"] === false ? { ...safe, isError: true } : safe;
        } finally { state.signal = undefined; state.call = undefined; }
      };
      const pending = tail.then(run, run);
      tail = pending.catch(() => {});
      return pending;
    } }, true);
    names.push(tool.name);
  }
  return names;
}
