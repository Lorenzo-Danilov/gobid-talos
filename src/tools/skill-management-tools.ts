import { prepareSkill } from "../skills/skill-runtime.js";
import { skillPackageNote, skillPackagesOf } from "../skills/skill-packages.js";
import { packageParts } from "../skills/skill-folder.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { normalizeHookSpec } from "../hooks/spec.js";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import type { ToolRegistry } from "./registry.js";
import type { Skill } from "../skills/skills.js";
import { defaultSkillScope, skillRoot, type SkillScope } from "../skills/skill-create.js";
import { installSkill } from "../skills/skill-install.js";
import { preparePluginSource } from "../plugins/sources.js";
import { pluginFiles, pluginPath } from "../plugins/paths.js";
import { homeDirFromEnv } from "../core/env-paths.js";
import { protocolError, protocolResult } from "./protocol-catalog.js";

export function registerSkillManagementTools(tools: ToolRegistry, env: NodeJS.ProcessEnv, skills: () => readonly Skill[], installed: (path: string) => void): void {
  const create = tools.get("skill_create");
  if (create) tools.register({ ...create, handler: async (input, ctx) => {
    const result = await create.handler(input, { ...ctx, env });
    if (typeof result === "string") {
      const scope = input["scope"] === "project" || input["scope"] === "user" ? input["scope"] as SkillScope : defaultSkillScope(ctx.cwd);
      installed(join(skillRoot(scope, ctx.cwd, homeDirFromEnv(env)), String(input["name"]).trim(), "SKILL.md"));
      const made = skillPackagesOf(ctx.tools) ? skills().find(skill => skill.name === String(input["name"]).trim()) : undefined;
      if (made) return result + await skillPackageNote(made, ctx);
    }
    return result;
  } });
  const search = tools.get("skill_search");
  if (search) tools.register({ ...search, handler: async input => {
    const query = String(input["query"] ?? "").toLowerCase(), words = query.split(/\s+/).filter(Boolean);
    const limit = Math.max(1, Math.min(50, Number(input["limit"]) || 5));
    const ranked = skills().filter(skill => !skill.disableModelInvocation).map(skill => ({ skill, score: words.reduce((n, word) => n + Number(`${skill.name} ${skill.description}`.toLowerCase().includes(word)), 0) }))
      .filter(hit => hit.score || !words.length).sort((a, b) => b.score - a.score).slice(0, limit);
    return JSON.stringify(ranked.map(({ skill }) => ({ name: skill.name, description: skill.description })));
  } });
  const invoke = async (input: Readonly<Record<string, unknown>>, ctx: import("../core/types.js").ToolContext) => {
    const skill = skills().find(skill => skill.name === String(input["name"] ?? ""));
    if (!skill || skill.disableModelInvocation) return protocolError("not_found", "Skill non disponibile al modello: usa skill_search");
    await ctx.grantSkillPermissions?.(skill.name, skill.allowedTools ?? []);
    const args = String(input["arguments"] ?? "");
    const body = await prepareSkill(skill, args, ctx, skill.context === "fork" ? "later" : "load");
    if (skill.context !== "fork") {
      if ((skill.model || skill.effort || skill.hooks) && !ctx.activateSkill) return protocolError("unavailable", "Questo host non applica i controlli runtime della skill inline");
      await ctx.activateSkill?.(skill); return body;
    }
    const hooks: import("../plugins/manifest.js").PluginHook[] = [];
    for (const [event, groups] of Object.entries(skill.hooks ?? {})) for (const group of Array.isArray(groups) ? groups : []) {
      const row = group as Record<string, unknown>;
      for (const raw of Array.isArray(row["hooks"]) ? row["hooks"] : []) hooks.push(normalizeHookSpec({ ...(raw as Record<string, unknown>), matcher: row["matcher"] ?? "" }, event));
    }
    const result = await invokeToolCall({ type: "tool_call", id: "skill-fork-" + Date.now(), name: "agent", input: {
      description: skill.name, prompt: body, background: skill.background !== false, subagent_type: skill.agent ?? "general-purpose",
      ...(skill.model && skill.model !== "inherit" ? { model: skill.model } : {}), ...(skill.effort ? { effort: skill.effort } : {}), ...(hooks.length ? { hooks } : {}),
    } }, packageParts(skill).tools.length || packageParts(skill).workflows.length || packageParts(skill).waiting ? { ...ctx, forkedSkill: skill } : ctx);
    return { output: result.output, isError: result.isError, ...(result.content ? { content: result.content } : {}) };
  };
  const load = tools.get("skill_load");
  if (load) tools.register({ ...load, description: load.description + " Applica argomenti e contesto dinamico; context=fork avvia davvero il sub agent configurato.", handler: invoke });
  tools.register({ name: "skill_invoke", capabilities: ["skills.invoke"], execution: "serial",
    description: "Invoca una skill installata con arguments. Applica le sostituzioni e il contesto dinamico con i permessi normali. context=fork avvia un sub agent reale con modello, effort e hook scoped; senza fork restituisce le istruzioni per il turno corrente.",
    schema: { type: "object", properties: { name: { type: "string" }, arguments: { type: "string" } }, required: ["name"] }, handler: invoke }, true);
  tools.register({ name: "skill_install", execution: "serial", capabilities: ["skills.install"],
    description: "Importa e rende subito utilizzabile una skill da una cartella con SKILL.md, un file SKILL.md o repository Git HTTPS. Conserva frontmatter e file di supporto, anche binari, senza eseguirli. subdirectory seleziona la skill nel repository. scope=project o user; overwrite=true solo per una sostituzione richiesta. Non rimandare l'utente a installazioni manuali.",
    schema: { type: "object", properties: { source: { type: "string" }, subdirectory: { type: "string" }, scope: { type: "string", enum: ["project", "user"] }, overwrite: { type: "boolean", default: false } }, required: ["source"] },
    handler: async (input, ctx) => {
      const source = String(input["source"] ?? "").trim(), scope = String(input["scope"] ?? defaultSkillScope(ctx.cwd));
      if (!source || !["project", "user"].includes(scope)) return protocolError("invalid_input", "Indica source e scope project/user");
      if (!await ctx.confirm("skill_install", `Importa skill da ${source} in ${scope}${input["overwrite"] === true ? ", sostituendo quella con lo stesso nome" : ""}`, ctx.signal) || ctx.signal.aborted) return protocolError("denied", "Importazione skill non autorizzata");
      let prepared: Awaited<ReturnType<typeof preparePluginSource>> | undefined;
      try {
        prepared = await preparePluginSource(source, ctx.cwd, env, ctx.signal);
        let selected = input["subdirectory"] ? pluginPath(prepared.path, String(input["subdirectory"])) : prepared.path;
        if (!selected.toLowerCase().endsWith(".md") && !existsSync(join(selected, "SKILL.md"))) {
          const candidates = pluginFiles(selected, ".", file => file.endsWith("/SKILL.md") || file.endsWith("\\SKILL.md"));
          if (candidates.length !== 1) return protocolError("selection_required", "Indica subdirectory della skill; nessuna copia installata", { candidates: candidates.slice(0, 50).map(file => relative(prepared!.path, file)) });
          selected = join(candidates[0]!, "..");
        }
        ctx.signal.throwIfAborted();
        const result = installSkill(selected, ctx.cwd, env, scope as SkillScope, input["overwrite"] === true); installed(result.path);
        return protocolResult({ ...result, installed: true, available: skills().some(skill => skill.path === result.path), next: "skill_load" });
      } catch { return protocolError("install_failed", "Skill non importata: controlla percorso, formato, nome già presente o file non supportati"); }
      finally { prepared?.cleanup(); }
    } }, true);
}
