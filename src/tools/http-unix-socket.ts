import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { safeToolPath } from "./builtin.js";
import { sandboxPolicy } from "../core/sandbox.js";
import { hookToolContext } from "../hooks/tool-context.js";
import type { ToolContext } from "../core/types.js";

export async function authorizeUnixSocket(path: unknown, ctx: ToolContext, url: URL, method: string) {
  if (process.platform === "win32" || typeof process.getuid !== "function") throw new Error("Socket Unix non supportato su questo host");
  if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path || /[\x00-\x1f\x7f]/.test(path) || Buffer.byteLength(path) > 100) throw new Error("Percorso socket Unix non valido");
  const inspect = async () => {
    ctx.signal.throwIfAborted();
    if (sandboxPolicy(ctx.env).enabled) throw new Error("I socket host non sono disponibili con sandbox attiva");
    await safeToolPath(ctx, path);
    const call = { type: "tool_call" as const, id: "http-socket", name: "read_file", input: { path } };
    ctx.guardToolCall?.(call);
    ctx.guardNestedToolCall?.(call);
    const decision = ctx.permissionDecision?.(call);
    if (decision === "deny") throw new Error("Accesso al socket negato dai permessi file");
    if (await realpath(path) !== path) throw new Error("Il socket deve usare un percorso canonico senza collegamenti");
    const socket = await lstat(path), parent = await lstat(dirname(path));
    if (!socket.isSocket() || socket.uid !== process.getuid!() || !parent.isDirectory() || parent.uid !== process.getuid!() || (parent.mode & 0o077) !== 0) throw new Error("Il socket richiede proprietario corrente e directory privata");
    return { identity: `${socket.dev}:${socket.ino}:${parent.dev}:${parent.ino}`, ask: decision === "ask" };
  };
  const identity = await inspect();
  if (identity.ask && !await ctx.confirm("permission_rule_ask", `Read socket: ${path}`, ctx.signal)) throw new Error("Accesso al socket non autorizzato dalla regola file");
  if (!await ctx.confirm("web_fetch_socket", `${method} ${url.href}\n${path}`, ctx.signal)) throw new Error("Connessione al socket non autorizzata");
  hookToolContext.getStore()?.revalidatePermissionCall?.();
  const revalidate = async () => {
    const current = await inspect();
    if (current.identity !== identity.identity || current.ask && !identity.ask) throw new Error("Socket o permessi cambiati durante la richiesta");
  };
  await revalidate();
  return { path, revalidate };
}
