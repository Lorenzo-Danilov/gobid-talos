import { selectPluginVersion } from "../plugins/version-selection.js";
import { pluginSecretBackend, configurePluginSecretBackend } from "../plugins/secrets.js";
import { updatePluginScope } from "../plugins/scopes.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { marketplaces as registeredMarketplaces, refreshMarketplace, configureMarketplace } from "../plugins/marketplaces.js";
import { installPluginPlan } from "../plugins/install-plan.js";
import { updateInstalledPlugin } from "../plugins/update.js";
import { installedPluginRoot } from "../plugins/store.js";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import type { Harness } from "../core/bootstrap.js";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { installedPlugins, pluginsRoot, installPlugin, scaffoldPlugin } from "../plugins/store.js";
import { inspectPlugin, type PluginDescriptor } from "../plugins/manifest.js";
import { pluginPath } from "../plugins/paths.js";
import { installedPluginSources, pluginCandidates, preparePluginSource, type PluginCandidate } from "../plugins/sources.js";
import { selectOption } from "./selector.js";
import { openLinkButton } from "./link-button.js";
import { editPluginComponent, configurePlugin, type PluginPanelOptions } from "./plugin-editor.js";
import { tr } from "./i18n.js";
import { showModDiagnostics } from "./mod-diagnostics-menu.js";

export function pluginSummary(plugin: PluginDescriptor): string[] {
  return [`${plugin.name} · ${plugin.version} · ${plugin.format}`, plugin.description, "",
    `${plugin.skills.length} skill · ${plugin.commands.length} comandi · ${plugin.agents.length} agenti · ${plugin.hooks.length} hook · ${Object.keys(plugin.mcp).length} server MCP`,
    ...(plugin.modules?.length ? [`Mod JavaScript: ${plugin.modules.length} moduli · esegue codice del plugin`] : []),
    ...(plugin.environment?.get.length ? [tr("Variabili lette: {names}", "Environment reads: {names}", { names: plugin.environment.get.join(", ") })] : []),
    ...(plugin.environment?.set.length ? [tr("Variabili modificate: {names}", "Environment writes: {names}", { names: plugin.environment.set.join(", ") })] : []),
    ...(plugin.promptRead ? [tr("Accesso dichiarato alla bozza del prompt", "Declared prompt draft access")] : []),
    ...(plugin.entry ? [tr("Estensione JavaScript Talos presente", "Talos JavaScript extension included")] : []),
    ...plugin.skills.map(file => "Skill: " + file.replace(plugin.root + "/", "")),
    ...plugin.commands.map(command => `/${plugin.name}:${command.name} · ${command.description}`),
    ...plugin.agents.map(file => "Agente: " + file.replace(plugin.root + "/", "")),
    ...plugin.hooks.map(hook => `Hook: ${hook.event} · ${hook.matcher || "*"}`),
    ...(plugin.dependencies ?? []).map(dependency => `Dipendenza: ${dependency.name}${dependency.version ? " " + dependency.version : ""}`),
    ...Object.keys(plugin.lsp ?? {}).map(name => `LSP: ${name}`),
    ...(plugin.outputStyles ?? []).map(path => `Stile: ${path.split(/[\\/]/).at(-1)}`),
    ...(plugin.bin ? [`Bin: ${plugin.bin}`] : []),
    ...Object.keys(plugin.mcp).map(name => `MCP: ${name}`),
    ...Object.keys(plugin.userConfig).map(key => tr("Opzione da configurare: ", "Configurable option: ") + key),
    ...plugin.warnings.map(warning => "Nota: " + warning),
  ];
}
export async function showPluginsMenu(opts: PluginPanelOptions & { harness: Harness; args?: string }): Promise<void> {
  const { harness, ctl, theme, terminalColumns, signal } = opts, env = harness.env;
  const common = { ctl, theme, terminalColumns, signal, commandList: true, fullHeight: true, wide: true, striped: true, coloredRows: true, accentRows: true, labelRatio: .3 };
  const show = async (title: string, detail: string | readonly string[]) => { await selectOption({ ...common, title, messageView: true, initialDetails: true,
    options: [{ label: "", detail: typeof detail === "string" ? detail : detail.join("\n"), value: true }] }); };
  const refresh = async () => { await harness.plugins.reload(signal); harness.reloadSkills(); ctl.refresh?.(); };
  const input = (label: string, initialValue = "") => ctl.promptInput(label, { panelTitle: "/plugins", initialValue, maxLength: 12000 });
  const toolContext = { cwd: harness.config.cwd, env, signal, sessionId: harness.session?.id, tools: harness.tools,
    confirm: async (action: string, detail: string) => !!(await selectOption({ ...common, title: action, hint: detail,
      options: [{ label: tr("Conferma", "Confirm"), detail: "", value: true }, { label: tr("Annulla", "Cancel"), detail: "", value: false }] }))?.value };
  const chooseCandidate = async (candidates: readonly PluginCandidate[]) => {
    let offset = 0;
    while (!signal.aborted) {
      const page = candidates.slice(offset, offset + 50);
      const choice = await selectOption({ ...common, title: tr("Scegli il plugin da importare", "Choose a plugin to import"), filterable: true,
        searchPlaceholder: tr("Cerca in questa pagina", "Search this page"), hint: `${offset + 1}–${offset + page.length}/${candidates.length}`, options: [
          ...page.map(candidate => ({ label: candidate.label, detail: candidate.source, value: candidate.path })),
          ...(offset + 50 < candidates.length ? [{ label: tr("Mostra altri 50", "Show 50 more"), detail: "", value: "__next__", alwaysVisible: true }] : []),
          ...(offset ? [{ label: tr("Pagina precedente", "Previous page"), detail: "", value: "__previous__", alwaysVisible: true }] : []),
        ] });
      if (!choice) return;
      if (choice.value === "__next__") { offset += 50; continue; }
      if (choice.value === "__previous__") { offset = Math.max(0, offset - 50); continue; }
      return choice.value;
    }
  };
  const importSource = async (source?: string) => {
    if (!source) {
      const sources = installedPluginSources(env, harness.config.cwd);
      const sourceChoice = await selectOption({ ...common, title: tr("Importa plugin", "Import plugin"), filterable: true,
        searchPlaceholder: tr("Cerca un plugin di Claude Code o Codex", "Search Claude Code or Codex plugins"), options: [
          { label: tr("Cartella o repository Git…", "Folder or Git repository…"), detail: tr("Percorso locale, URL HTTPS o owner/repo", "Local path, HTTPS URL or owner/repo"), value: "__manual__", alwaysVisible: true },
          ...sources.slice(0, 50).map(candidate => ({ label: candidate.label, detail: candidate.source, value: candidate.path })),
          ...(sources.length > 50 ? [{ label: tr("Sfoglia tutti i plugin rilevati", "Browse all detected plugins"), detail: String(sources.length), value: "__all__", alwaysVisible: true }] : []),
        ] });
      if (!sourceChoice) return;
      source = sourceChoice.value === "__manual__" ? (await input(tr("Cartella plugin/marketplace o repository Git HTTPS", "Plugin/marketplace folder or HTTPS Git repository")))?.trim() : sourceChoice.value === "__all__" ? await chooseCandidate(sources) : sourceChoice.value;
    }
    if (!source || signal.aborted) return;
    ctl.setStatus(tr("Leggo il pacchetto…", "Reading the package…"));
    const prepared = await preparePluginSource(source, harness.config.cwd, env, signal);
    ctl.setStatus(null);
    try {
      const candidates = pluginCandidates(prepared.path, source);
      if (!candidates.length) throw new Error("Nessun plugin con manifest compatibile trovato nella sorgente.");
      const path = candidates.length === 1 ? candidates[0]!.path : await chooseCandidate(candidates);
      if (!path || signal.aborted) return;
      if (path.startsWith("https://")) { await importSource(path); return; }
      const plugin = inspectPlugin(path);
      await show(tr("Anteprima compatibilità", "Compatibility preview"), pluginSummary(plugin));
      if (signal.aborted) return;
      const confirm = await selectOption({ ...common, title: `${tr("Importa", "Import")} ${plugin.name}`, hint: tr("Hook ed estensioni eseguono codice; MCP avvia o collega i server configurati.", "Hooks and extensions execute code; MCP starts or connects configured servers."), options: [
        { label: tr("Importa e attiva", "Import and enable"), detail: tr("Copia indipendente in Talos · attiva i componenti compatibili", "Independent Talos copy · enable compatible components"), value: "enable" },
        { label: tr("Importa disattivato", "Import disabled"), detail: tr("Conserva i file e configura prima di attivare", "Keep files and configure before enabling"), value: "disabled" },
        { label: tr("Annulla", "Cancel"), detail: "", value: "cancel" },
      ] });
      if (!confirm || confirm.value === "cancel" || signal.aborted) return;
      const marketplace = registeredMarketplaces(env).find(item => item.source === source);
      await installPluginPlan(env, path, confirm.value === "enable", marketplace ? `${plugin.name}@${marketplace.name}` : source, toolContext);
      await refresh();
      await show(tr("Plugin importato", "Plugin imported"), [plugin.name, harness.plugins.errors.get(plugin.name) ?? tr("Disponibile in /plugins", "Available in /plugins")]);
    } finally { prepared.cleanup(); ctl.setStatus(null); }
  };
  const create = async () => {
    const name = (await input(tr("Nome del plugin (es. workflow-azienda)", "Plugin name (e.g. company-workflow)")))?.trim(); if (!name) return;
    const description = await input(tr("Descrizione: cosa fa e quando usarlo", "Description: what it does and when to use it")); if (!description?.trim()) return;
    const instructions = await input(tr("Istruzioni del workflow iniziale", "Initial workflow instructions")); if (!instructions?.trim()) return;
    const kind = await selectOption({ ...common, title: tr("Tipo di plugin", "Plugin type"), options: [
      { label: tr("Plugin portabile", "Portable plugin"), detail: "Skill · comando · agente · manifest Claude Code e Codex", value: false },
      { label: tr("Plugin + estensione JavaScript", "Plugin + JavaScript extension"), detail: tr("Aggiunge un entry point con la Extension API Talos", "Adds an entry point using the Talos Extension API"), value: true },
    ] });
    if (!kind || signal.aborted) return;
    const staging = mkdtempSync(join(tmpdir(), "talos-plugin-create-"));
    try {
      const plugin = scaffoldPlugin(join(staging, name), name, description, instructions, kind.value);
      const confirm = await selectOption({ ...common, title: tr("Crea plugin", "Create plugin"), options: [
        { label: tr("Crea e attiva", "Create and enable"), detail: join(pluginsRoot(env), plugin.name), value: true },
        { label: tr("Annulla", "Cancel"), detail: "", value: false },
      ] });
      if (!confirm?.value || signal.aborted) return;
      installPlugin(env, plugin.root, true, "Creato in Talos"); await refresh();
      await show(tr("Plugin creato", "Plugin created"), [join(pluginsRoot(env), plugin.name), ...pluginSummary(inspectPlugin(join(pluginsRoot(env), plugin.name)))]);
    } finally { rmSync(staging, { recursive: true, force: true }); }
  };
  const marketplacesFile = join(talosConfigDir(env), "plugins.json");
  const marketplaces = async () => {
    while (!signal.aborted) {
      const saved = readConfigObject(marketplacesFile)["marketplaces"];
      const sources = Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string") : [];
      const choice = await selectOption({ ...common, title: "Marketplace", options: [
        { label: tr("Aggiungi marketplace", "Add marketplace"), detail: tr("Cartella locale o repository Git HTTPS", "Local folder or HTTPS Git repository"), value: "__add__" },
        ...sources.map(source => ({ label: source, detail: tr("Sfoglia e importa plugin", "Browse and import plugins"), value: source })),
      ] });
      if (!choice) return;
      if (choice.value === "__add__") {
        const source = (await input(tr("Percorso o repository del marketplace", "Marketplace path or repository")))?.trim();
        if (source) await refreshMarketplace(env, source, signal, undefined, harness.config.cwd);
      } else {
        const action = await selectOption({ ...common, title: choice.value, options: [
          { label: tr("Sfoglia marketplace", "Browse marketplace"), detail: "", value: "browse" },
          { label: tr("Aggiorna catalogo", "Refresh catalog"), detail: "", value: "refresh" },
          { label: tr("Aggiornamenti automatici", "Automatic updates"), detail: tr("Aggiorna i pacchetti su disco; applica con Ricarica", "Update packages on disk; apply with Reload"), value: "auto" },
          { label: tr("Rimuovi sorgente", "Remove source"), detail: tr("Mantieni i plugin già installati", "Keep installed plugins"), value: "remove" },
        ] });
        if (action?.value === "browse") { await refreshMarketplace(env, choice.value, signal, undefined, harness.config.cwd); await importSource(choice.value); }
        if (action?.value === "refresh") await refreshMarketplace(env, choice.value, signal, undefined, harness.config.cwd);
        if (action?.value === "auto") {
          const record = registeredMarketplaces(env).find(item => item.source === choice.value) ?? await refreshMarketplace(env, choice.value, signal, undefined, harness.config.cwd);
          const approved = await selectOption({ ...common, title: record.name, hint: "Autorizza aggiornamenti futuri del codice da questa sorgente. Le modifiche locali vengono conservate.",
            options: [{ label: record.autoUpdate ? "Disabilita aggiornamenti automatici" : "Abilita aggiornamenti automatici", detail: record.source, value: true }, { label: "Annulla", detail: "", value: false }] });
          if (approved?.value) configureMarketplace(env, record.name, !record.autoUpdate);
        }
        if (action?.value === "remove") { const record = registeredMarketplaces(env).find(item => item.source === choice.value); if (record) configureMarketplace(env, record.name, null); else updateConfigObject(marketplacesFile, current => ({ ...current, marketplaces: sources.filter(source => source !== choice.value) })); }
      }
    }
  };
  try {
    if (opts.args?.trim()) {
      const args = opts.args.trim();
      if (args === "create") { await create(); return; }
      if (args === "diagnostics") { await showModDiagnostics(harness.tools.middleware, opts); return; }
      if (args.startsWith("install ") || args.startsWith("import ")) { await importSource(args.replace(/^\S+\s+/, "")); return; }
    }
    while (!signal.aborted) {
      const installed = installedPlugins(env), native = harness.host.inventory().filter(item => !item.id.startsWith("plugin:") && !item.id.startsWith("hook:"));
      const choice = await selectOption({ ...common, title: "/plugins", filterable: true, searchPlaceholder: tr("Cerca plugin o estensione", "Search plugins or extensions"), options: [
        { label: tr("Crea plugin", "Create plugin"), detail: tr("Skill, comandi, agenti, hook, MCP ed estensioni Talos", "Skills, commands, agents, hooks, MCP and Talos extensions"), value: "__create__", alwaysVisible: true },
        { label: tr("Importa plugin", "Import plugin"), detail: "Claude Code · Codex · Agent Plugins · cartella / Git", value: "__import__", alwaysVisible: true },
        { label: "Marketplace", detail: tr("Aggiungi e sfoglia cataloghi", "Add and browse catalogs"), value: "__market__", alwaysVisible: true },
        ...installed.map(record => ({ label: record.name, detail: `${harness.plugins.errors.has(record.name) ? tr("Da configurare / errore", "Needs configuration / error") : record.enabled ? tr("Attivo", "Enabled") : tr("Disattivato", "Disabled")} · ${record.source}`, value: record.name })),
        ...native.map(item => ({ label: item.id, detail: tr("Estensione nativa", "Native extension") + ` · ${item.loaded ? "on" : "off"}`, value: "__native__" + item.id })),
        { label: "Pulisci cache versioni", detail: "Conserva versioni in uso, selezioni dei progetti e modifiche locali", value: "__gc__", alwaysVisible: true },
        { label: "Archiviazione segreti", detail: pluginSecretBackend(env) === "file" ? "File privato · 0600" : "Portachiavi / helper", value: "__secrets__", alwaysVisible: true },
        { label: tr("Diagnostica hook", "Hook diagnostics"), detail: tr("Invocazioni ancora attive dopo timeout o cancellazione", "Invocations still pending after timeout or cancellation"), value: "__diagnostics__", alwaysVisible: true },
      ] });
      if (!choice || signal.aborted) return;
      try {
        if (choice.value === "__gc__") { const result = await invokeToolCall({ type: "tool_call", id: "plugin-gc-ui-" + Date.now(), name: "plugin_manage", input: { action: "gc", dry_run: false } }, toolContext); await show("/plugins · cache", result.output); continue; }
        if (choice.value === "__secrets__") {
          const backend = await selectOption({ ...common, title: "/plugins · segreti", hint: "Migra i segreti dei plugin e degli scope. I dati originali restano disponibili se il backend non risponde.", options: [{ label: "Portachiavi di sistema", detail: "Secret Service Linux · secret-tool richiesto", value: "system" as const }, { label: "File privato", detail: "Permessi 0600 · contenuto non cifrato", value: "file" as const }] });
          if (backend) { configurePluginSecretBackend(env, backend.value); await refresh(); } continue;
        }
        if (choice.value === "__create__") { await create(); continue; }
        if (choice.value === "__import__") { await importSource(); continue; }
        if (choice.value === "__market__") { await marketplaces(); continue; }
        if (choice.value === "__diagnostics__") { await showModDiagnostics(harness.tools.middleware, opts); continue; }
        if (choice.value.startsWith("__native__")) {
          const id = choice.value.slice(10), item = native.find(item => item.id === id); if (!item) continue;
          const action = await selectOption({ ...common, title: id, options: [
            { label: item.enabled ? tr("Disattiva", "Disable") : tr("Attiva", "Enable"), detail: [...item.tools, ...item.commands, ...item.events].join(", "), value: "toggle" },
            { label: tr("Dettagli", "Details"), detail: "", value: "details" },
          ] });
          if (action?.value === "toggle") { const result = await harness.host.setEnabled(id, !item.enabled); if (!result.ok) throw new Error(result.reason); }
          if (action?.value === "details") await show(id, JSON.stringify(item, null, 2));
          continue;
        }
        const record = installed.find(item => item.name === choice.value); if (!record) continue;
        const plugin = inspectPlugin(installedPluginRoot(env, record.name));
        const action = await selectOption({ ...common, title: plugin.name, hint: plugin.description, options: [
          { label: record.enabled ? tr("Disattiva", "Disable") : tr("Attiva", "Enable"), detail: tr("Applica senza riavvio", "Apply without restart"), value: "toggle" },
          ...(plugin.channels?.length ? [{ label: "Canali", detail: `${plugin.channels.length} ingressi MCP · attivazione esplicita`, value: "channels" }] : []),
          { label: "Scope", detail: record.scope ?? "user", value: "scope" },
          { label: "Eval del plugin", detail: "Valida la suite o esegui confronti con/senza plugin", value: "eval" },
          { label: tr("Componenti e compatibilità", "Components and compatibility"), detail: tr("Skill, comandi, agenti, hook, MCP e limitazioni", "Skills, commands, agents, hooks, MCP and limitations"), value: "inspect" },
          { label: tr("Aggiungi / modifica componente", "Add / edit component"), detail: tr("Personalizza il pacchetto", "Customize the package"), value: "edit" },
          { label: tr("Configura opzioni", "Configure options"), detail: `${Object.keys(plugin.userConfig).length} userConfig`, value: "options" },
          { label: tr("Apri cartella", "Open folder"), detail: plugin.root, value: "folder" },
          { label: tr("Aggiorna dalla sorgente", "Update from source"), detail: tr("Conserva le modifiche locali e verifica la nuova versione", "Preserve local edits and review the new version"), value: "update" },
          { label: tr("Ricarica plugin", "Reload plugin"), detail: tr("Applica le modifiche ai file", "Apply file changes"), value: "reload" },
          { label: tr("Disinstalla", "Uninstall"), detail: tr("Rimuovi la copia Talos; sorgente invariata", "Remove Talos copy; keep original source"), value: "remove" },
        ] });
        if (!action || signal.aborted) continue;
        const manageChosen = async (action: string) => {
          const result = await invokeToolCall({ type: "tool_call", id: "plugin-ui-" + Date.now(), name: "plugin_manage", input: { name: plugin.name, action, scope: record.scope ?? "user" } },
            { ...toolContext, confirm: (permission, detail) => permission === "plugin_manage" ? Promise.resolve(true) : toolContext.confirm(permission, detail) });
          if (result.isError) throw new Error(result.output);
          await refresh();
        };
        if (action.value === "toggle") await manageChosen(record.enabled ? "disable" : "enable");
        if (action.value === "channels") {
          if (!harness.session?.id) throw new Error("Canali senza sessione");
          const channel = await selectOption({ ...common, title: "/plugins · canali", hint: "Consenti a una sorgente esterna di notificare questa sessione. I permessi dei tool restano applicati.", options: (plugin.channels ?? []).map(channel => { const server = `plugin.${plugin.name}.${channel.server}`; return { label: channel.displayName, detail: harness.plugins.mcp.channelEnabled(server, harness.session.id) ? "Disattiva canale" : "Attiva canale", value: server }; }) });
          if (channel) harness.plugins.mcp.setChannel(channel.value, harness.session.id, !harness.plugins.mcp.channelEnabled(channel.value, harness.session.id));
        }
        if (action.value === "scope") {
          const scope = await selectOption({ ...common, title: "/plugins · scope", options: [{ label: "Progetto", detail: ".talos/plugins.json · condivisibile", value: "project" as const }, { label: "Locale", detail: "Solo questo progetto e questo utente", value: "local" as const }] });
          if (scope) { selectPluginVersion(env, plugin.root, scope.value, record.enabled, record.source); await refresh(); }
        }
        if (action.value === "eval") {
          const action = await selectOption({ ...common, title: "/plugins · eval", options: [{ label: "Valida suite", detail: "Nessuna chiamata al modello", value: "list" }, { label: "Esegui eval", detail: "Confronto reale con e senza plugin · tool di sola lettura", value: "run" }] });
          if (action) { const result = await invokeToolCall({ type: "tool_call", id: "eval-ui-" + Date.now(), name: "plugin_eval", input: { action: action.value, path: plugin.root } }, toolContext); await show("/plugins · eval", result.output); }
        }
        if (action.value === "inspect") await show(plugin.name, [...pluginSummary(plugin), ...(harness.plugins.errors.has(plugin.name) ? [harness.plugins.errors.get(plugin.name)!] : [])]);
        if (action.value === "edit" && await editPluginComponent(plugin, opts)) await refresh();
        if (action.value === "options") { if (Object.keys(plugin.userConfig).length || plugin.outputStyles?.length) { await configurePlugin(plugin, env, opts, record.scope); await refresh(); } else await show(plugin.name, tr("Nessuna opzione userConfig dichiarata.", "No userConfig options declared.")); }
        if (action.value === "folder" && !await openLinkButton(pathToFileURL(plugin.root).href)) await show(plugin.name, plugin.root);
        if (action.value === "reload") await refresh();
        if (action.value === "update") { await updateInstalledPlugin(env, plugin.name, toolContext); await refresh(); }
        if (action.value === "remove") {
          const confirm = await selectOption({ ...common, title: tr("Disinstalla plugin", "Uninstall plugin"), options: [
            { label: tr("Annulla", "Cancel"), detail: plugin.name, value: false },
            { label: tr("Disinstalla", "Uninstall"), detail: plugin.root, value: true },
          ] });
          if (confirm?.value) await manageChosen("remove");
        }
      } catch (error) { if (!signal.aborted) await show(tr("Plugin: operazione non riuscita", "Plugin operation failed"), (error as Error).message); }
    }
  } catch (error) { ctl.setStatus(null); if (!signal.aborted) await show("/plugins", (error as Error).message); }
}
