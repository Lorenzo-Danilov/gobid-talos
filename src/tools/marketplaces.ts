import type { ToolRegistry } from "./registry.js";
import { marketplaces, marketplaceEntries, marketplaceProblems, refreshMarketplace, configureMarketplace } from "../plugins/marketplaces.js";
import { preparePluginSource } from "../plugins/sources.js";
import { inspectPlugin } from "../plugins/manifest.js";
import { installPluginPlan } from "../plugins/install-plan.js";

export function registerMarketplaceTools(tools: ToolRegistry, env: NodeJS.ProcessEnv, reload: (signal: AbortSignal) => Promise<void>): void {
  tools.register({ name: "plugin_marketplace", execution: "serial", capabilities: ["plugins.marketplaces"],
    description: "Registra, sfoglia, aggiorna o rimuove marketplace persistenti. action=install installa plugin e dipendenze dal catalogo. auto_update abilita aggiornamenti autorizzati su disco; le versioni in esecuzione restano separate. Rimuovere un catalogo mantiene i plugin installati.",
    schema: { type: "object", properties: { action: { type: "string", enum: ["list", "add", "refresh", "remove", "install", "auto_update"] }, source: { type: "string" }, marketplace: { type: "string" }, plugin: { type: "string" }, enabled: { type: "boolean" } }, required: ["action"] },
    handler: async (input, ctx) => {
      const action = String(input["action"]), name = String(input["marketplace"] ?? "");
      if (action === "list") return JSON.stringify({ marketplaces: marketplaces(env), plugins: marketplaceEntries(env, name || undefined), problems: marketplaceProblems(env, name || undefined) });
      if (!["add", "refresh", "remove", "install", "auto_update"].includes(action)) return { isError: true, output: "Azione marketplace non valida" };
      const record = marketplaces(env).find(item => item.name === name), source = String(input["source"] ?? record?.source ?? "");
      if (!await ctx.confirm("plugin_marketplace", `${action}: ${name || source}${action === "auto_update" && input["enabled"] === true ? " · autorizza aggiornamenti futuri dei pacchetti da questa sorgente" : ""}`, ctx.signal)) return { isError: true, output: "Operazione marketplace non autorizzata" };
      ctx.signal.throwIfAborted();
      if (action === "add" || action === "refresh") return JSON.stringify(await refreshMarketplace(env, source, ctx.signal, record?.name, ctx.cwd));
      if (!record) return { isError: true, output: "Marketplace non registrato" };
      if (action === "remove" || action === "auto_update") { configureMarketplace(env, name, action === "remove" ? null : input["enabled"] === true); return "Marketplace aggiornato"; }
      const candidate = marketplaceEntries(env, name).find(entry => entry.label === String(input["plugin"]));
      if (!candidate) return { isError: true, output: "Plugin non trovato nel marketplace" };
      const prepared = await preparePluginSource(candidate.path, ctx.cwd, env, ctx.signal);
      try { const plugin = await installPluginPlan(env, prepared.path, !inspectPlugin(prepared.path).startsDisabled, `${candidate.label}@${name}`, ctx); await reload(ctx.signal); return JSON.stringify({ installed: plugin.name, version: plugin.version, enabled: !plugin.startsDisabled }); }
      finally { prepared.cleanup(); }
    },
  }, true);
}
