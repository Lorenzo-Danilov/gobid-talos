import type { ToolRegistry } from "./registry.js";
import type { HookRuntime, HookStatus } from "../hooks/runtime.js";
import { HOOK_EVENTS, normalizeHook, type HookScope } from "../hooks/definition.js";
import { saveHook, removeHook } from "../hooks/store.js";
import { protocolResult, protocolError } from "./protocol-catalog.js";

import type { PluginRuntime } from "../plugins/runtime.js";
import { recordOrEmpty } from "../core/values.js";

export const hookSummary = (entry: HookStatus) => ({ id: entry.hook.id, scope: entry.scope, event: entry.hook.event,
  description: entry.hook.description, matcher: entry.hook.matcher, enabled: entry.hook.enabled, active: entry.active,
  requires_trust: entry.requiresTrust, timeout: entry.hook.timeout, last_run: entry.lastRun ?? null });
export function registerHookTools(tools: ToolRegistry, runtime: HookRuntime, plugins?: PluginRuntime): void {
  tools.register({ name: "hooks_list", capabilities: ["hooks.list"],
    description: "Elenca gli hook personali, di progetto e dei plugin, eventi, matcher, stato attivo e ultima esecuzione. Gli hook dei plugin si modificano nel pacchetto e con plugin_manage reload. Non esegue comandi e non restituisce valori env o comandi potenzialmente riservati.",
    schema: { type: "object", properties: {} }, handler: async () => protocolResult({ hooks: runtime.inventory().map(hookSummary),
      plugins: (plugins?.hooks() ?? []).map(entry => ({ id: entry.key, plugin: entry.plugin, event: entry.hook.event, matcher: entry.hook.matcher, active: entry.active, last_run: entry.lastRun ?? null, managed_by: "plugin" })),
      errors: [...runtime.errors] }) }, true);
  const properties = { if: { type: "string" }, once: { type: "boolean" }, asyncRewake: { type: "boolean" }, onFailure: { type: "string", enum: ["block", "continue"] }, server: { type: "string" }, tool: { type: "string" }, input: { type: "object" }, id: { type: "string" }, scope: { type: "string", enum: ["user", "project"], default: "project" },
    type: { type: "string", enum: ["command", "http", "prompt", "agent", "mcp_tool"] }, prompt: { type: "string" }, model: { type: "string" }, url: { type: "string" }, headers: { type: "object", additionalProperties: { type: "string" } }, async: { type: "boolean" }, shell: { type: "string", enum: ["bash", "powershell"] },
    description: { type: "string" }, event: { type: "string", enum: [...HOOK_EVENTS] }, command: { type: "string" },
    args: { type: "array", items: { type: "string" }, description: "Presente: eseguibile e argomenti separati; assente: comando shell" },
    matcher: { type: "string", description: "Regex per nomi dei tool (Talos o alias Bash/Edit/Write); per SessionStart filtra startup/resume/clear/fork" },
    timeout: { type: "number", minimum: 1, maximum: 120, default: 30 }, enabled: { type: "boolean", default: true },
    env: { type: "object", additionalProperties: { type: "string" }, description: "Variabili del processo hook: preferisci segreti già presenti nell'ambiente, senza copiarli nella configurazione" } };
  tools.register({ name: "hook_create", execution: "serial", capabilities: ["hooks.create"],
    description: "Crea e attiva subito un hook command, http, prompt o agent di Talos per eventi sessione, prompt e tool. Riceve JSON su stdin; exit 2/decision block può bloccare, additionalContext aggiunge contesto. args assente usa shell, args=[] usa l'eseguibile direttamente. Non può concedere permessi. Non sovrascrive hook esistenti. Richiede il normale gate dei permessi; non rimandare l'utente alla configurazione manuale.",
    schema: { type: "object", properties, required: ["id", "event"] }, handler: async (input, ctx) => {
      try {
        const scope = String(input["scope"] ?? "project"); if (!["user", "project"].includes(scope)) return protocolError("invalid_input", "scope deve essere user o project");
        const hook = normalizeHook(input);
        if (!await ctx.confirm("hook_create", `Crea hook ${scope}:${hook.id}\n${hook.event} · ${hook.matcher || "tutti"}\n${hook.command || hook.prompt || hook.url || ""}${hook.args ? ` ${JSON.stringify(hook.args)}` : ""}\n${hook.enabled ? "Attiva dalla prossima occorrenza dell'evento" : "Salva disattivato"}`, ctx.signal) || ctx.signal.aborted) return protocolError("denied", "Creazione hook non autorizzata");
        saveHook(runtime.env, runtime.cwd, scope as HookScope, hook); runtime.approve(scope as HookScope, hook.id); await runtime.reload();
        const entry = runtime.inventory().find(entry => entry.key === `${scope}:${hook.id}`);
        return entry ? protocolResult({ created: true, ...hookSummary(entry) }) : protocolError("load_failed", "Hook salvato ma non caricato; controlla hooks_list");
      } catch (error) { return protocolError("create_failed", (error as Error).message); }
    } }, true);
  tools.register({ name: "hook_manage", execution: "serial", capabilities: ["hooks.manage"],
    description: "Ispeziona, modifica, attiva, disattiva, rimuove, ricarica o prova un hook. action=test esegue davvero il comando con payload JSON sintetico dopo permesso; non finge un evento reale. patch contiene i campi da modificare (event,type,command,args,prompt,model,url,headers,async,shell,matcher,description,timeout,enabled,env). Non aggira i permessi o il trust del progetto.",
    schema: { type: "object", properties: { id: { type: "string" }, scope: properties.scope,
      action: { type: "string", enum: ["inspect", "update", "enable", "disable", "remove", "reload", "test"] },
      patch: { type: "object", additionalProperties: true }, payload: { type: "object", additionalProperties: true } }, required: ["id", "action"] },
    handler: async (input, ctx) => {
      try {
        const scope = String(input["scope"] ?? "project"), key = `${scope}:${String(input["id"] ?? "")}`;
        const entry = runtime.inventory().find(entry => entry.key === key), action = String(input["action"] ?? "");
        if (!entry) return protocolError("not_found", "Hook non trovato: usa hooks_list");
        if (action === "inspect") return protocolResult(hookSummary(entry));
        if (!["update", "enable", "disable", "remove", "reload", "test"].includes(action)) return protocolError("invalid_input", "Azione hook non valida");
        const hook = action === "update" ? normalizeHook({ ...entry.hook, ...recordOrEmpty(input["patch"]), id: entry.hook.id }) : entry.hook;
        if (!await ctx.confirm("hook_manage", `${action}: hook ${key}\n${hook.event} · ${hook.matcher || "tutti"}\n${hook.command || hook.prompt || hook.url || ""}${hook.args ? ` ${JSON.stringify(hook.args)}` : ""}`, ctx.signal) || ctx.signal.aborted) return protocolError("denied", "Gestione hook non autorizzata");
        if (action === "test") {
          const outcome = await runtime.test(key, recordOrEmpty(input["payload"]), ctx.signal);
          return protocolResult({ tested: true, ...hookSummary(runtime.inventory().find(entry => entry.key === key)!), outcome: outcome ?? null });
        }
        if (action === "remove") { removeHook(runtime.env, runtime.cwd, entry.scope, entry.hook.id); await runtime.reload(); return protocolResult({ id: entry.hook.id, scope, removed: true }); }
        if (action !== "reload") saveHook(runtime.env, runtime.cwd, entry.scope, { ...hook, ...(action === "enable" || action === "disable" ? { enabled: action === "enable" } : {}) }, true);
        runtime.approve(entry.scope, hook.id); await runtime.reload();
        return protocolResult(hookSummary(runtime.inventory().find(entry => entry.key === key)!));
      } catch (error) { return protocolError("manage_failed", (error as Error).message); }
    } }, true);
}
