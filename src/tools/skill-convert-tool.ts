import { homeDirFromEnv } from "../core/env-paths.js";
import { errorText } from "../core/values.js";
import type { ExtensionHost } from "../extensions/loader.js";
import { convertExtension, planConversion } from "../skills/skill-convert.js";
import { skillRoot } from "../skills/skill-create.js";
import type { ToolRegistry } from "./registry.js";
import { toolFailure } from "./tool-result.js";

export function registerSkillConvertTool(tools: ToolRegistry, host: ExtensionHost, env: NodeJS.ProcessEnv): void {
  tools.register({ name: "extensions_to_skill", capabilities: ["extensions.convert"], continuations: ["skill_load"], execution: "serial",
    description: "Converte un'estensione esistente in una skill che la contiene: sposta il file in <skill>/extensions, cosi' istruzioni, strumenti e workflow stanno in un solo pacchetto. Resta attiva come prima, comandi e scorciatoie compresi. description dice cosa fa e quando usarla, body le istruzioni operative; se mancano si ricavano dagli strumenti. Richiede conferma.",
    schema: { type: "object", properties: { id: { type: "string", description: "nome dell'estensione da extensions_list" }, name: { type: "string", description: "nome della skill, minuscolo con trattini" },
      description: { type: "string" }, body: { type: "string" } }, required: ["id"], additionalProperties: false },
    handler: async (input, ctx) => {
      try {
        const text = (key: string): string | undefined => typeof input[key] === "string" ? input[key] : undefined;
        const plan = planConversion(host, { id: text("id") ?? "", name: text("name"), description: text("description"), body: text("body") }, tool => tools.get(tool)?.description ?? "");
        const root = skillRoot(plan.entry.scope ?? "project", ctx.cwd, homeDirFromEnv(env));
        if (!await ctx.confirm("extensions_to_skill", `Sposta ${plan.path} nella skill ${plan.name} (${root})`, ctx.signal)) return toolFailure("conversione non autorizzata");
        ctx.signal.throwIfAborted(); ctx.revalidatePermissionCall?.();
        const created = await convertExtension(host, tools, plan, root);
        return `estensione ${plan.entry.id} convertita nella skill ${plan.name}: ${created.skillFile}\nstrumenti: ${plan.entry.tools.join(", ")}, attivi da subito e ai prossimi avvii`;
      } catch (error) { return toolFailure(errorText(error)); }
    } }, true);
}
