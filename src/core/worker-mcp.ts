import { McpRuntime } from "../mcp/runtime.js";
import { mcpRootPaths } from "../mcp/roots.js";
import type { McpConnectionConfig } from "../mcp/config.js";
import type { ToolRegistry } from "../tools/registry.js";

export function workerMcpWorkspace(options: {
  tools: ToolRegistry; cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal;
  roots: readonly string[]; configurations: Readonly<Record<string, McpConnectionConfig>>;
  owned?: McpRuntime;
}): { update(roots: readonly string[], signal: AbortSignal): Promise<void>; close(): void } {
  let owned = options.owned, unmirror: (() => void) | undefined;
  let updating = false, closed = false;
  const controller = new AbortController();
  let roots: readonly string[] = [options.cwd, ...options.roots], isolated = false;
  const matches = (name: string, servers: readonly string[]) => servers.some(server => name.startsWith(`mcp__${server}__`));
  return {
    async update(paths, signal) {
      if (closed) throw new Error("Runtime MCP del worker chiuso");
      if (updating) throw new Error("Aggiornamento directory del worker già in corso");
      updating = true;
      try {
        const bound = AbortSignal.any([options.signal, signal, controller.signal]); bound.throwIfAborted();
        const next = mcpRootPaths(options.cwd, paths);
        if (JSON.stringify(roots) === JSON.stringify(next)) return;
        if (isolated) {
          const failed = await owned!.setRoots(next, bound);
          if (failed.length || bound.aborted) {
            await owned!.setRoots(roots);
            bound.throwIfAborted(); throw new Error("Aggiornamento root MCP del worker non riuscito: " + failed.join(", "));
          }
          roots = next; return;
        }
        const names = options.tools.names().filter(name => name.startsWith("mcp__") && options.tools.get(name)?._meta?.["talos.modTool"] !== true);
        const ownServers = new Set(Object.keys(owned?.configurations() ?? {}));
        const servers = Object.keys(options.configurations).filter(server => ownServers.has(server) || names.some(name => matches(name, [server])));
        if (names.some(name => !matches(name, servers))) throw new Error("Server MCP ereditato senza configurazione isolabile; directory del worker conservate");
        if (!servers.length) { roots = next; return; }
        const configs = Object.fromEntries(servers.map(server => [server, options.configurations[server]!]));
        const revision = options.tools.revision;
        const staging = options.tools.scoped({});
        for (const name of names) staging.remove(name);
        const replacement = new McpRuntime(staging, options.env, options.cwd, () => configs, false);
        try {
          await replacement.setRoots(next, bound);
          await replacement.reload(bound); bound.throwIfAborted();
          if (closed) throw new Error("Runtime MCP del worker chiuso");
          if (replacement.errors.size || replacement.authRequired.size) throw new Error("Impossibile isolare gli MCP del worker: " + [...replacement.errors.values(), ...replacement.authRequired.values()].join("; "));
          if (options.tools.revision !== revision || JSON.stringify(mcpRootPaths(options.cwd, paths)) !== JSON.stringify(next)) throw new Error("Directory o strumenti del worker cambiati durante la connessione MCP");
        } catch (error) { replacement.close(); throw error; }
        owned?.close();
        for (const name of names) options.tools.remove(name);
        unmirror = staging.mirrorTo(options.tools, name => matches(name, servers));
        owned = replacement; isolated = true; roots = next;
      } finally { updating = false; }
    },
    close() { closed = true; controller.abort(); owned?.close(); unmirror?.(); },
  };
}
