import { dependentPlugins, leftoverPluginData } from "../plugins/store.js";
import { isRemotePlugin } from "../plugins/catalog-entries.js";
import { collectPluginVersions } from "../plugins/version-lifecycle.js";
import { updatePluginScope, clearPluginScope, pluginScopeView } from "../plugins/scopes.js";
import { updateInstalledPlugin } from "../plugins/update.js";
import { installedPluginRoot } from "../plugins/store.js";
import { installPluginPlan } from "../plugins/install-plan.js";
import { normalizePluginOptions } from "../plugins/options.js";
import type { ToolRegistry } from "./registry.js";
import { pluginName, pluginPath } from "../plugins/paths.js";
import { scaffoldPlugin, installedPlugins, installPlugin, updatePlugin, uninstallPlugin } from "../plugins/store.js";
import { inspectPlugin } from "../plugins/manifest.js";
import { preparePluginSource, pluginCandidates } from "../plugins/sources.js";
import type { PluginRuntime } from "../plugins/runtime.js";
import { protocolResult, protocolError } from "./protocol-catalog.js";

export function registerPluginTools(tools: ToolRegistry, env: NodeJS.ProcessEnv, live?: { runtime: PluginRuntime; refreshSkills(): unknown }): void {
  const reload = async (signal: AbortSignal) => { await live?.runtime.reload(signal); live?.refreshSkills(); };
  const summary = (name: string) => {
    const record = installedPlugins(env).find(record => record.name === name);
    const plugin = inspectPlugin(installedPluginRoot(env, name));
    return { name, scope: record?.scope ?? "user", native: !!plugin.entry, entry: plugin.entry ?? null,
      tools: [...new Set([...(live?.runtime.toolNames(name) ?? []), ...tools.names().filter(toolName => tools.get(toolName)?._meta?.["talos.modOwner"] === name)])].filter(toolName => tools.get(toolName)).map(toolName => {
        const tool = tools.get(toolName)!;
        return {name: toolName, description: tool.description, inputSchema: tool.schema, capabilities: tool.capabilities ?? []};
      }), installed: true, enabled: record?.enabled ?? false, active: !!live && !!record?.enabled && !live.runtime.errors.has(name),
      path: plugin.root, warnings: plugin.warnings, requires_configuration: !!live?.runtime.errors.has(name),
      option_keys: Object.keys(plugin.userConfig), skills: plugin.skills.length, commands: plugin.commands.map(command => `${name}:${command.name}`), agents: plugin.agents.length, dependencies: plugin.dependencies ?? [], lsp: Object.keys(plugin.lsp ?? {}), outputStyles: (plugin.outputStyles ?? []).map(path => path.split(/[\\/]/).at(-1)), runtime_error: live?.runtime.errors.get(name) ?? null, mcp: Object.keys(plugin.mcp) };
  };
  tools.register({ name: "plugins_list", capabilities: ["plugins.list"], description: "Elenca i plugin Talos installati, abilitati o disabilitati. Le opzioni sensibili non vengono mostrate.",
    schema: { type: "object", properties: {} }, handler: async () => JSON.stringify(installedPlugins(env).map(record => ({ name: record.name, enabled: record.enabled, source: record.source, scope: record.scope ?? "user" }))) }, true);
  tools.register({ name: "plugin_create", execution: "serial",
    capabilities: ["plugins.create"],
    description: "Crea un plugin portabile su richiesta dell’utente: manifest Claude Code, Codex e Agent Plugins, skill, comando e agente iniziali. "
      + "native=true aggiunge un entry point JavaScript con Extension API Talos. install=true installa e attiva subito; altrimenti modifica i file e usa plugin_install per attivarlo, senza rimandare l'utente al pannello. Richiede il normale permesso di scrittura/esecuzione.",
    schema: { type: "object", properties: { name: { type: "string" }, description: { type: "string" }, instructions: { type: "string" }, native: { type: "boolean" }, install: { type: "boolean", default: false } }, required: ["name", "description", "instructions"] },
    handler: async (input, ctx) => {
      try {
        const name = pluginName(input["name"]), description = String(input["description"] ?? ""), instructions = String(input["instructions"] ?? "");
        if (description.length > 2000 || instructions.length > 30000) throw new Error("Descrizione o istruzioni troppo lunghe.");
        const target = pluginPath(ctx.cwd, `.talos/plugin-dev/${name}`);
        const activate = input["install"] === true;
        if (activate && !live) return protocolError("unavailable", "Runtime plugin non disponibile");
        if (!await ctx.confirm(activate ? "plugin_install" : "write_file", `Crea plugin ${name} in ${target}${activate ? ", installa e attiva skill, comandi, agenti ed eventuale codice nativo" : ""}`, ctx.signal) || ctx.signal.aborted) return { output: "Creazione del plugin non autorizzata.", isError: true };
        const plugin = scaffoldPlugin(target, name, description, instructions, input["native"] === true);
        if (activate) { installPlugin(env, plugin.root); await reload(ctx.signal); return protocolResult(summary(name)); }
        return JSON.stringify({ name: plugin.name, path: plugin.root, entry: plugin.entry ?? null, install: `/plugins install ${plugin.root}`, components: { skills: plugin.skills.length, commands: plugin.commands.length, agents: plugin.agents.length } });
      } catch (error) { return { output: (error as Error).message, isError: true }; }
    } }, true);
  tools.register({ name: "plugin_install", execution: "serial", capabilities: ["plugins.install"],
    description: "Installa un plugin locale o Git HTTPS (anche Claude Code/Codex), poi lo attiva e ricarica nella sessione corrente. source è cartella/repository, subdirectory seleziona una cartella nel repository; plugin seleziona una voce di marketplace. Non esegue script npm. Gli avvisi di compatibilità e lo stato reale sono restituiti; non sovrascrive plugin esistenti.",
    schema: { type: "object", properties: { source: { type: "string" }, subdirectory: { type: "string" }, plugin: { type: "string" }, enabled: { type: "boolean", default: true }, scope: { type: "string", enum: ["user", "project", "local"] } }, required: ["source"] },
    handler: async (input, ctx) => {
      if (!live) return protocolError("unavailable", "Runtime plugin non disponibile");
      const source = String(input["source"] ?? "").trim(); if (!source) return protocolError("invalid_input", "source mancante");
      const enabled = input["enabled"] !== false, scope = input["scope"] ?? "user";
      if (!["user", "project", "local"].includes(String(scope))) return protocolError("invalid_input", "Scope plugin non valido");
      if (scope !== "user" && env["TALOS_PLUGIN_PROJECT_TRUSTED"] !== "1") return protocolError("denied", "Scope progetto non fidato");
      if (!await ctx.confirm("plugin_install", `Importa plugin da ${source}${enabled ? " e attiva comandi, skill, hook, MCP ed eventuale codice nativo" : " senza eseguirlo"}`, ctx.signal) || ctx.signal.aborted) return protocolError("denied", "Installazione non autorizzata");
      let prepared: Awaited<ReturnType<typeof preparePluginSource>> | undefined, nested: typeof prepared;
      try {
        prepared = await preparePluginSource(source, ctx.cwd, env, ctx.signal);
        let directory = input["subdirectory"] ? pluginPath(prepared.path, String(input["subdirectory"])) : prepared.path;
        const candidates = pluginCandidates(directory);
        const selected = input["plugin"] ? candidates.find(candidate => candidate.label === input["plugin"]) : candidates.length === 1 ? candidates[0] : undefined;
        if (!selected) return protocolError("selection_required", "Indica plugin o subdirectory; nessun plugin è stato installato", { candidates: candidates.slice(0, 50).map(candidate => candidate.label) });
        if (isRemotePlugin(selected.path)) { nested = await preparePluginSource(selected.path, ctx.cwd, env, ctx.signal); directory = nested.path; }
        else directory = selected.path;
        ctx.signal.throwIfAborted();
        const plugin = await installPluginPlan(env, directory, enabled && (input["enabled"] === true || !inspectPlugin(directory).startsDisabled), source, ctx, scope !== "user", scope === "project" || scope === "local" ? scope : undefined);
        await reload(ctx.signal);
        return protocolResult(summary(plugin.name));
      } catch (error) { return protocolError("install_failed", "Installazione non completata: " + (error as Error).message.slice(0, 1500)); }
      finally { nested?.cleanup(); prepared?.cleanup(); }
    } }, true);
  tools.register({ name: "plugin_manage", execution: "serial", capabilities: ["plugins.manage"],
    description: "action=inspect espone percorso, entry point nativo e contratti dei tool effettivamente registrati dal plugin (nome, descrizione, inputSchema, capabilities). Per promuovere un plugin dal progetto a globale usa plugin_install con source=path e scope=user. action=gc mostra la cache eliminabile; dry_run=false rimuove solo versioni inutilizzate preservando pin, lease attivi e modifiche locali. Ispeziona, abilita, disabilita, ricarica, configura aggiorna o rimuove un plugin Talos e applica la modifica subito. Non restituisce opzioni riservate. Per impostazioni sensibili usa riferimenti a variabili d'ambiente o l'input privato di /plugins. Le azioni che eseguono codice o modificano file passano dai permessi.",
    schema: { type: "object", properties: { name: { type: "string" }, action: { type: "string", enum: ["inspect", "enable", "disable", "reload", "configure", "remove", "update", "gc"] }, dry_run: { type: "boolean", default: true }, force: { type: "boolean" }, scope: { type: "string", enum: ["user", "project", "local"] }, options: { type: "object", additionalProperties: {} } }, required: ["action"] },
    handler: async (input, ctx) => {
      try {
        if (input["action"] === "gc") {
          const preview = collectPluginVersions(env);
          if (input["dry_run"] !== false) return protocolResult({ ...preview });
          if (!await ctx.confirm("plugin_cache_gc", `Rimuovi ${preview.candidates.length} versioni di cache inutilizzate. Versioni pinnate, processi vivi e file modificati vengono conservati.`, ctx.signal)) return protocolError("denied", "Pulizia cache non autorizzata");
          ctx.signal.throwIfAborted(); return protocolResult({ ...collectPluginVersions(env, true) });
        }
        const name = pluginName(input["name"]), action = String(input["action"]);
        if (!installedPlugins(env).some(record => record.name === name)) return protocolError("not_found", "Plugin non installato");
        if (action === "inspect") return protocolResult(summary(name));
        if (!["enable", "disable", "reload", "configure", "remove", "update"].includes(action)) return protocolError("invalid_input", "Azione plugin non valida");
        if (!live) return protocolError("unavailable", "Runtime plugin non disponibile");
        const scope = input["scope"] ?? installedPlugins(env).find(record => record.name === name)?.scope ?? "user";
        if (!["user", "project", "local"].includes(String(scope))) throw new Error("Scope plugin non valido");
        if (action === "update") { const result = await updateInstalledPlugin(env, name, ctx, input["force"] === true, scope as "user" | "project" | "local"); await reload(ctx.signal); return protocolResult({ ...result, ...summary(name) }); }
        const view = pluginScopeView(env, scope as "user" | "project" | "local");
        const rawOptions = input["options"];
        if (action === "configure" && (!rawOptions || typeof rawOptions !== "object" || Array.isArray(rawOptions))) return protocolError("invalid_input", "options deve essere un oggetto");
        if (!await ctx.confirm("plugin_manage", `${action}: plugin ${name}; applica la modifica alle risorse della sessione`, ctx.signal) || ctx.signal.aborted) return protocolError("denied", "Modifica non autorizzata");
        if (action === "enable") {
          const record = installedPlugins(view).find(record => record.name === name); if (!record) throw new Error("Plugin non disponibile nello scope richiesto");
          await installPluginPlan(env, installedPluginRoot(view, name), true, record.source, ctx, true, scope === "project" || scope === "local" ? scope : undefined);
          await reload(ctx.signal); return protocolResult({ ...summary(name), selected_scope: scope });
        }
        if ((scope === "project" || scope === "local") && action !== "reload") {
          const plugin = inspectPlugin(installedPluginRoot(view, name));
          if (action === "remove") clearPluginScope(env, name, scope);
          else updatePluginScope(env, name, scope, action === "configure" ? { options: rawOptions as Record<string, unknown> } : { enabled: action === "enable" }, plugin.userConfig);
          await reload(ctx.signal);
          if (action === "remove" && !installedPlugins(env).some(record => record.name === name)) return protocolResult({ name, removed: true, scope });
          return protocolResult({ ...summary(name), ...(action === "remove" ? { override_removed: true, scope } : {}) });
        }
        const stopped = ["disable", "remove"].includes(action) ? dependentPlugins(view, name) : [];
        if (action === "disable") updatePlugin(view, name, { enabled: false });
        if (action === "configure") {
          const record = installedPlugins(view).find(record => record.name === name)!;
          const plugin = inspectPlugin(installedPluginRoot(view, name));
          updatePlugin(view, name, { options: normalizePluginOptions(plugin.userConfig, { ...record.options, ...rawOptions as Record<string, unknown> }) });
        }
        if (action === "remove") { updatePlugin(view, name, { enabled: false }); await reload(ctx.signal); uninstallPlugin(view, name); const data = leftoverPluginData(view, name); return protocolResult({ name, removed: true, ...(stopped.length ? { stopped_dependents: stopped } : {}), ...(data ? { data_left_in: data } : {}) }); }
        await reload(ctx.signal); return protocolResult({ ...summary(name), ...(stopped.length ? { stopped_dependents: stopped } : {}) });
      } catch (error) { return protocolError("manage_failed", "Gestione plugin non completata: " + (error as Error).message.slice(0, 1500)); }
    } }, true);
}
