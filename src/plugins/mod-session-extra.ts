import { errorText } from "../core/values.js";
import { existsSync, readFileSync, statSync } from "node:fs";
import { arch, release, type } from "node:os";
import { delimiter, join } from "node:path";
import type { ExtensionApi, ExtensionContext } from "../extensions/types.js";
import type { ToolContext } from "../core/types.js";
import { sessionFilePath } from "../core/session.js";
import { sessionScratchpad } from "../core/session-temp.js";
import { talosConfigDir } from "../core/env-paths.js";
import { redactToolResult } from "../core/secrets.js";

type Data = Record<string, unknown>;
const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn", "bun", "pip", "uv", "poetry", "cargo", "go", "brew", "apt", "dnf", "pacman", "winget", "choco"];
const RUNTIMES = ["node", "bun", "deno", "python3", "python", "ruby", "java", "go", "rustc", "dotnet", "php"];

export function onPath(command: string, env: NodeJS.ProcessEnv): boolean {
  const suffixes = process.platform === "win32" ? (env["PATHEXT"] ?? ".EXE;.CMD;.BAT").split(";") : [""];
  return (env["PATH"] ?? "").split(delimiter).some(dir => dir && suffixes.some(suffix => {
    try { return statSync(join(dir, command + suffix)).isFile(); } catch { return false; }
  }));
}

export function sessionPlatform(env: NodeJS.ProcessEnv = process.env): "macos" | "windows" | "wsl" | "linux" | "unknown" {
  if (process.platform === "darwin") return "macos";
  if (process.platform === "win32") return "windows";
  if (process.platform !== "linux") return "unknown";
  if (env["WSL_DISTRO_NAME"] || /microsoft/i.test(release())) return "wsl";
  try { if (/microsoft/i.test(readFileSync("/proc/version", "utf8"))) return "wsl"; } catch { }
  return "linux";
}

export function createModSessionExtra(options: { plugin: string; api: ExtensionApi; ctx: ExtensionContext; current: () => ToolContext | undefined; sessionId: () => string;
  invoke: (tool: string, input: Data) => Promise<string>; lifetime: AbortSignal }) {
  const { ctx, current } = options;
  const env = () => current()?.env ?? process.env;
  const pending = new Set<Promise<unknown>>();
  let drainOnShutdown = false;
  const commandResult = async (command: string, args: string) => {
    const result = JSON.parse(await options.invoke("command_run", { command, args })) as Data;
    if (result.deny) throw new Error(String(result.deny));
    return result;
  };
  return {
    info: () => {
      const active = current(), id = options.sessionId(), dir = active?.sessionDir;
      const scratchpad = dir ? sessionScratchpad(env(), dir, id) : null;
      return { transcriptPath: dir ? sessionFilePath(dir, id) : "", ...(scratchpad ? { scratchpadDir: scratchpad } : {}),
        agentType: active?.kingdom?.self ? "subagent" : "main", configRoot: talosConfigDir(env()), platform: sessionPlatform(env()), isHosted: false,
        isScreenReader: env()["TALOS_SCREEN_READER"] === "1" };
    },
    machine: () => ({ sysname: type(), release: release(), machine: arch(),
      packageManagers: PACKAGE_MANAGERS.filter(name => onPath(name, env())), runtimes: RUNTIMES.filter(name => onPath(name, env())) }),
    redact: (text: string) => {
      if (typeof text !== "string") throw new Error("session.redact richiede un testo");
      const active = current();
      return redactToolResult({ cwd: active?.cwd ?? ctx.cwd, env: env(), fsRoots: active?.fsRoots, filePolicy: active?.filePolicy },
        { type: "tool_result", callId: "redact", output: text, isError: false }).output;
    },
    identity: () => ({ kind: "local" }),
    waitUntil: (work: PromiseLike<unknown>, settings: { label?: string } = {}) => {
      if (!work || typeof (work as { then?: unknown }).then !== "function") throw new Error("session.waitUntil richiede una promessa");
      if (settings.label !== undefined && typeof settings.label !== "string") throw new Error("label di waitUntil non valida");
      const tracked = Promise.resolve(work).catch(() => {}).finally(() => pending.delete(tracked));
      pending.add(tracked);
      if (!drainOnShutdown) {
        drainOnShutdown = true;
        options.api.on("session_shutdown", () => Promise.allSettled([...pending]).then(() => undefined));
      }
    },
    compact: async (input: Data = {}) => {
      if (Object.keys(input).some(key => key !== "instructions") || input.instructions !== undefined && typeof input.instructions !== "string") throw new Error("Argomenti session.compact non validi");
      await commandResult("compact", String(input.instructions ?? ""));
      return { messages: [] };
    },
    load: async (input: Data) => {
      if (!input || typeof input !== "object" || input.messages !== undefined) throw new Error("session.load accetta solo { id } in Talos");
      if (typeof input.id !== "string" || !/^[\w.:-]{1,128}$/.test(input.id)) throw new Error("Id di sessione non valido");
      if (!current()?.sessionDir || !existsSync(sessionFilePath(current()!.sessionDir!, input.id))) return { skip: "sessione non trovata" };
      await commandResult("resume", input.id);
      return { id: input.id };
    },
    send: async (input: Data) => {
      const to = typeof input.to === "string" ? input.to : input.to && typeof input.to === "object" ? (input.to as Data).sessionId : undefined;
      if (typeof to !== "string" || !to || typeof input.text !== "string" || !input.text) throw new Error("session.send richiede to e text");
      try { await options.invoke("send_message", { to, message: input.text }); return { isDelivered: true }; }
      catch (error) { options.lifetime.throwIfAborted(); return { isDelivered: false, reason: (errorText(error)).slice(0, 500) }; }
    },
  };
}
