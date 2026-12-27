import type { Tool } from "../core/types.js";
import { SkillCreateError, createSkill, defaultSkillScope, planSkill, skillRoot, type SkillFileInput, type SkillScope } from "../skills/skill-create.js";
import { homeDirFromEnv } from "../core/env-paths.js";
import { toolFailure } from "./tool-result.js";
import { CommandWorkflowStore, validateWorkflow, type CommandWorkflow } from "../core/command-workflows.js";

function supportFiles(raw: unknown): readonly SkillFileInput[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return "errore: files deve essere un array di {path, content}";
  const out: SkillFileInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || typeof (item as Record<string, unknown>)["path"] !== "string") {
      return "errore: ogni file di supporto vuole path (relativo) e content";
    }
    const rec = item as Record<string, unknown>;
    out.push({ path: String(rec["path"]), content: String(rec["content"] ?? "") });
  }
  return out;
}

function packagedWorkflows(raw: unknown, store: CommandWorkflowStore, skill: string): { readonly workflows: readonly CommandWorkflow[]; readonly moved: readonly string[] } {
  if (raw !== undefined && !Array.isArray(raw)) throw new SkillCreateError("workflows deve essere un array di definizioni o di nomi");
  const moved: string[] = [];
  const workflows = ((raw ?? []) as unknown[]).map(item => {
    if (typeof item === "string") {
      const saved = store.read(item);
      if (!saved || store.skillOf(item)) throw new SkillCreateError(`workflow ${item} non trovato fra quelli salvati`);
      moved.push(saved.name);
      return saved;
    }
    const workflow = validateWorkflow(item), owner = store.skillOf(workflow.name);
    if (store.read(workflow.name) && owner !== skill) throw new SkillCreateError(`esiste gia' il workflow ${workflow.name}: passane il nome per spostarlo nella skill`);
    return workflow;
  });
  return { workflows, moved };
}

export const skillCreateTool: Tool = {
  name: "skill_create",
  execution: "serial",
  description:
    "Crea una skill riutilizzabile quando l'utente lo chiede (\"crea una skill per X\"): scrive <radice>/<name>/SKILL.md " +
    "con frontmatter name/description piu' eventuali file di supporto. scope=project (.talos/skills del progetto) o " +
    "user (~/.talos/skills, vale in ogni progetto); default project dentro un repository git, altrimenti user: se la " +
    "scelta e' ambigua chiedila con ask_user. La description dice cosa fa e QUANDO usarla; il body contiene istruzioni " +
    "concise e operative; mai segreti. Richiede conferma. La skill e' subito caricabile con skill_load.",
  schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "slug kebab-case, nome della cartella e della skill (es. rilascio-npm)" },
      description: { type: "string", description: "una riga: cosa fa e quando usarla (in base a cosa l'utente chiedera')" },
      body: { type: "string", description: "istruzioni Markdown della skill (contenuto di SKILL.md dopo il frontmatter)" },
      scope: { type: "string", enum: ["project", "user"], description: "dove salvarla; default project in un repo git, altrimenti user" },
      allowed_tools: { type: "array", items: { type: "string" }, description: "facoltativo: strumenti consentiti alla skill" },
      files: {
        type: "array",
        description: "facoltativo: file di supporto (script, modelli, riferimenti) relativi alla cartella della skill",
        items: {
          type: "object",
          properties: { path: { type: "string" }, content: { type: "string" } },
          required: ["path", "content"],
        },
      },
      extensions: {
        type: "array",
        description: "facoltativo ma preferito quando serve uno strumento da chiamare: estensioni salvate in extensions/ dentro la skill, sempre attive dopo un solo consenso",
        items: { type: "object", properties: { name: { type: "string" }, code: { type: "string", description: "modulo con export default api => api.registerTool({name, description, schema, handler})" } }, required: ["name", "code"] },
      },
      workflows: { type: "array", description: "facoltativo: procedure a piu' comandi salvate in workflows/ dentro la skill; ogni voce e' una definizione come in workflow action=create, oppure il nome di un workflow salvato da spostare qui", items: {} },
      overwrite: { type: "boolean", description: "true solo se l'utente vuole sostituire una skill esistente con lo stesso nome" },
    },
    required: ["name", "description", "body"],
  },
  handler: async (input, ctx) => {
    const rawScope = String(input["scope"] ?? "").trim();
    if (rawScope && rawScope !== "project" && rawScope !== "user") return toolFailure("errore: scope deve essere project o user");
    const scope: SkillScope = rawScope ? (rawScope as SkillScope) : defaultSkillScope(ctx.cwd);
    const files = supportFiles(input["files"]);
    if (typeof files === "string") return toolFailure(files);
    const allowedTools = Array.isArray(input["allowed_tools"]) ? (input["allowed_tools"] as unknown[]).map(String) : [];
    const rawExtensions = input["extensions"] ?? [];
    if (!Array.isArray(rawExtensions) || rawExtensions.some(item => typeof item?.name !== "string" || typeof item?.code !== "string")) return toolFailure("errore: extensions deve essere un array di {name, code}");
    const request = {
      extensions: rawExtensions as { name: string; code: string }[],
      name: String(input["name"] ?? ""),
      description: String(input["description"] ?? ""),
      body: String(input["body"] ?? ""),
      allowedTools,
      files,
      overwrite: input["overwrite"] === true,
    };
    const store = new CommandWorkflowStore(ctx.cwd, ctx.env ?? process.env);
    const root = ctx.env ? skillRoot(scope, ctx.cwd, homeDirFromEnv(ctx.env)) : skillRoot(scope, ctx.cwd);
    try {
      const packed = packagedWorkflows(input["workflows"], store, request.name.trim());
      const complete = { ...request, workflows: packed.workflows };
      const plan = planSkill(root, complete);
      ctx.signal.throwIfAborted();
      const extra = plan.files.length ? ` (+${plan.files.length} file di supporto)` : "";
      const ok = await ctx.confirm("skill_create", `${scope}: ${plan.dir}/SKILL.md${extra}`);
      ctx.signal.throwIfAborted();
      if (!ok) return toolFailure("creazione della skill rifiutata dall'utente");
      const result = createSkill(root, complete);
      for (const workflow of packed.moved) store.delete(workflow);
      const name = request.name.trim();
      return [
        `skill ${result.replaced ? "sostituita" : "creata"} (${scope}): ${result.skillFile}`,
        ...result.files.map((f) => `file: ${f}`),
        `disponibile subito: skill_load ${name}, oppure /skill:${name} nel terminale.`,
        packed.workflows.length ? `workflow: ${packed.workflows.map(workflow => workflow.name).join(", ")}, in /workflow` : "",
        scope === "project" ? "Le skill di progetto si caricano all'avvio solo se il progetto e' fidato." : "",
      ].filter(Boolean).join("\n");
    } catch (err) {
      if (err instanceof SkillCreateError) return toolFailure(`errore: ${err.message}`);
      return toolFailure(`errore nella creazione della skill: ${(err as Error).message}`);
    }
  },
};
