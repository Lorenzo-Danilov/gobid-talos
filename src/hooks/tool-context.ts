import { AsyncLocalStorage } from "node:async_hooks";
import type { ToolContext } from "../core/types.js";
import { createToolExecutor } from "../core/tool-executor.js";
import type { HookSpec } from "./spec.js";

export const hookToolContext = new AsyncLocalStorage<ToolContext>();
export async function invokeMcpHook(hook: HookSpec, payload: unknown, signal: AbortSignal): Promise<string> {
  const ctx = hookToolContext.getStore(); if (!ctx?.tools) throw new Error("Evento senza contesto MCP autorizzato");
  const server = hook.server!.replace(/^plugin:([^:]+):(.+)$/, "plugin.$1.$2");
  const name = `mcp__${server}__${hook.tool}`;
  if (!ctx.tools.get(name)) throw new Error("Strumento MCP dell’hook non disponibile");
  const substitute = (value: unknown, depth: number): unknown => {
    if (depth > 10) throw new Error("Input hook MCP troppo annidato");
    if (typeof value === "string") return value.replace(/\$\{([\w.]+)\}/g, (_, path: string) => {
      let current = payload;
      for (const part of path.split(".")) {
        if (["__proto__", "constructor", "prototype"].includes(part) || !current || typeof current !== "object" || !Object.hasOwn(current, part)) throw new Error("Campo hook MCP non disponibile");
        current = (current as Record<string, unknown>)[part];
      }
      return typeof current === "string" ? current : JSON.stringify(current);
    });
    if (Array.isArray(value)) return value.map(item => substitute(item, depth + 1));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item, depth + 1)]));
    return value;
  };
  const result = await createToolExecutor({ ...ctx, signal })({ type: "tool_call", id: "hook-mcp-" + Date.now(), name,
    input: substitute(hook.input ?? {}, 0) as Record<string, unknown> });
  if (result.isError) throw new Error(result.output); return result.output;
}
