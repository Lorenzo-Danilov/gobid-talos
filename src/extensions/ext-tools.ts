import {registerExtensionAuthoringTools} from "./authoring-tools.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { ExtensionHost } from "./loader.js";

export function registerExtensionTools(tools: ToolRegistry, host: ExtensionHost): void {
  registerExtensionAuthoringTools(tools, host);
  tools.register({
    name: "extensions_list",
    capabilities: ["extensions.list"],
    continuations: ["extensions_inspect"],
    description:
      "Elenca le estensioni installate in .talos/extensions con il loro stato (abilitata/caricata) e cosa registrano (tool, comandi, shortcut, eventi, hook) piu' le impostazioni correnti.",
    schema: { type: "object", properties: {} },
    handler: async () => {
      const inv = host.inventory();
      if (!inv.length) return "Nessuna estensione installata in .talos/extensions.";
      const lines = inv.map((e) => {
        const state = e.enabled ? (e.loaded ? "abilitata" : "abilitata (non caricata)") : "DISABILITATA";
        const reg: string[] = [];
        if (e.tools.length) reg.push(`tool: ${e.tools.join(", ")}`);
        if (e.commands.length) reg.push(`comandi: /${e.commands.join(", /")}`);
        if (e.shortcuts.length) reg.push(`shortcut: ${e.shortcuts.join(", ")}`);
        if (e.flags.length) reg.push(`flag: ${e.flags.join(", ")}`);
        if (e.renderers.length) reg.push(`renderer: ${e.renderers.join(", ")}`);
        if (e.providers.length) reg.push(`provider: ${e.providers.join(", ")}`);
        if (e.events.length) reg.push(`eventi: ${e.events.join(", ")}`);
        if (e.systemHooks) reg.push(`hook system prompt: ${e.systemHooks}`);
        const opts = Object.keys(e.options).length ? `\n    impostazioni: ${JSON.stringify(e.options)}` : "";
        return `- ${e.id} [${state}${e.error ? "; errore: " + e.error : ""}${e.shadowedBy ? "; precedenza locale: " + e.shadowedBy : ""}]${reg.length ? `\n    ${reg.join("\n    ")}` : "\n    (nessuna registrazione)"}${opts}`;
      });
      return lines.join("\n");
    },
  });

  tools.register({
    name: "extensions_inspect", capabilities: ["extensions.inspect"], execution: "parallel",
    description: "Ispeziona una estensione Talos elencata da extensions_list: origine/entry point, stato e contratti dei tool realmente registrati (descrizione, inputSchema, capabilities). Non esegue codice né tool. Per creare tool propri usa extensions_create con codice nativo, poi extensions_load; extensions_promote copia l’estensione a livello globale.",
    schema: {type: "object", properties: {id: {type: "string"}}, required: ["id"]},
    handler: async input => {
      const id = String(input["id"] ?? ""), inventory = host.inventory();
      const entry = inventory.find(extension => extension.id === id) ?? inventory.find(extension => extension.id === host.resolveId(id));
      if (!entry) return {output: "Estensione non trovata; usa extensions_list", isError: true};
      return {output: JSON.stringify({id: entry.id, path: entry.path, scope: entry.scope, error: entry.error, shadowedBy: entry.shadowedBy, enabled: entry.enabled, loaded: entry.loaded,
        tools: entry.tools.flatMap(name => {
          const tool = tools.get(name);
          return tool ? [{name, description: tool.description, inputSchema: tool.schema, capabilities: tool.capabilities ?? []}] : [];
        }), commands: entry.commands})};
    },
  });

  tools.register({
    name: "extensions_set",
    capabilities: ["extensions.manage"],
    execution: "serial",
    description:
      "Gestisce un'estensione: abilitala/disabilitala o imposta un'opzione. L'impostazione e' persistita e le estensioni vengono ricaricate. Indica l'estensione con il nome del file (es. 'background-run.ts', anche senza estensione).",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "nome del file estensione (es. background-run.ts)" },
        enabled: { type: "boolean", description: "abilita (true) o disabilita (false) l'estensione" },
        option_key: { type: "string", description: "chiave dell'opzione da impostare" },
        option_value: { description: "valore dell'opzione (JSON: stringa/numero/bool/oggetto)" },
      },
      required: ["id"],
    },
    handler: async (input, ctx) => {
      const args = input as {
        id: string;
        enabled?: boolean;
        option_key?: string;
        option_value?: unknown;
      };
      const id = host.resolveId(args.id);
      if (!id) return `Estensione '${args.id}' non trovata in .talos/extensions.`;
      if (!await ctx.confirm("extensions_set", `Modifica e ricarica estensione ${id}${args.option_key ? `; opzione ${args.option_key}` : ""}`, ctx.signal) || ctx.signal.aborted)
        return { output: "Modifica dell'estensione non autorizzata", isError: true };
      const done: string[] = [];
      if (typeof args.enabled === "boolean") {
        const r = await host.setEnabled(id, args.enabled);
        if (!r.ok) return r.reason ?? "operazione fallita";
        done.push(args.enabled ? "abilitata" : "disabilitata");
      }
      if (args.option_key) {
        const r = await host.setOption(id, args.option_key, args.option_value);
        if (!r.ok) return r.reason ?? "operazione fallita";
        done.push(`opzione '${args.option_key}' impostata`);
      }
      if (!done.length) return `Nessuna modifica indicata per '${id}'. Usa enabled e/o option_key.`;
      return `${id}: ${done.join(", ")}. Estensioni ricaricate.`;
    },
  });
}
