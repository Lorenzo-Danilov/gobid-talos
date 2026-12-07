import type { Tool, ToolHandlerOutput } from "../core/types.js";
import { SkillCreateError, createSkill, defaultSkillScope, planSkill, skillRoot, type SkillFileInput, type SkillScope } from "../skills/skill-create.js";
import { homeDirFromEnv } from "../core/env-paths.js";

function fail(output: string): ToolHandlerOutput {
  return { output, isError: true };
}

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
      overwrite: { type: "boolean", description: "true solo se l'utente vuole sostituire una skill esistente con lo stesso nome" },
    },
    required: ["name", "description", "body"],
  },
  handler: async (input, ctx) => {
    const rawScope = String(input["scope"] ?? "").trim();
    if (rawScope && rawScope !== "project" && rawScope !== "user") return fail("errore: scope deve essere project o user");
    const scope: SkillScope = rawScope ? (rawScope as SkillScope) : defaultSkillScope(ctx.cwd);
    const files = supportFiles(input["files"]);
    if (typeof files === "string") return fail(files);
    const allowedTools = Array.isArray(input["allowed_tools"]) ? (input["allowed_tools"] as unknown[]).map(String) : [];
    const request = {
      name: String(input["name"] ?? ""),
      description: String(input["description"] ?? ""),
      body: String(input["body"] ?? ""),
      allowedTools,
      files,
      overwrite: input["overwrite"] === true,
    };
    const root = ctx.env ? skillRoot(scope, ctx.cwd, homeDirFromEnv(ctx.env)) : skillRoot(scope, ctx.cwd);
    try {
      const plan = planSkill(root, request);
      ctx.signal.throwIfAborted();
      const extra = plan.files.length ? ` (+${plan.files.length} file di supporto)` : "";
      const ok = await ctx.confirm("skill_create", `${scope}: ${plan.dir}/SKILL.md${extra}`);
      ctx.signal.throwIfAborted();
      if (!ok) return fail("creazione della skill rifiutata dall'utente");
      const result = createSkill(root, request);
      const name = request.name.trim();
      return [
        `skill ${result.replaced ? "sostituita" : "creata"} (${scope}): ${result.skillFile}`,
        ...result.files.map((f) => `file: ${f}`),
        `disponibile subito: skill_load ${name}, oppure /skill:${name} nel terminale.`,
        scope === "project" ? "Le skill di progetto si caricano all'avvio solo se il progetto e' fidato." : "",
      ].filter(Boolean).join("\n");
    } catch (err) {
      if (err instanceof SkillCreateError) return fail(`errore: ${err.message}`);
      return fail(`errore nella creazione della skill: ${(err as Error).message}`);
    }
  },
};
