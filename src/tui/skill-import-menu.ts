import type { Skill } from "../skills/skills.js";
import { defaultSkillScope, type SkillScope } from "../skills/skill-create.js";
import { importSkills, skillImportSources, skillsAtPath, type SkillImportResult } from "../skills/skill-import.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { normalizeImportPath } from "./import-path.js";
import { tr } from "./i18n.js";

export interface SkillImportMenuOptions {
  readonly ctl: InputControl;
  readonly theme: TuiTheme;
  readonly terminalColumns: () => number;
  readonly signal: AbortSignal;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly installed: readonly Skill[];
}

export function skillImportSummary(result: SkillImportResult, scope: SkillScope): readonly string[] {
  const where = scope === "project" ? ".talos/skills" : "~/.talos/skills";
  return [
    tr("Importate in {where}: {names}", "Imported into {where}: {names}", { where, names: result.imported.join(", ") || "0" }),
    ...(result.existing.length ? [tr("Già presenti, conservate: {names}", "Already present, preserved: {names}", { names: result.existing.join(", ") })] : []),
    ...result.failed.map(item => `${item.name}: ${item.error}`),
    ...(result.imported.length ? ["", tr("Le skill importate sono subito disponibili con /skill:<nome>.", "Imported skills are available right away with /skill:<name>.")] : []),
  ];
}

export async function showSkillImportMenu(opts: SkillImportMenuOptions): Promise<SkillImportResult | null> {
  const common = { ctl: opts.ctl, theme: opts.theme, terminalColumns: opts.terminalColumns, signal: opts.signal,
    commandList: true, wide: true, striped: true, fullHeight: true };
  const notify = async (lines: readonly string[]) => {
    await selectOption({ ...common, title: tr("Importazione skill", "Skill import"), messageView: true, initialDetails: true,
      options: [{ label: "", detail: lines.join("\n"), value: "close" }] });
  };
  const sources = skillImportSources(opts.env, opts.cwd);
  const source = await selectOption({ ...common, title: tr("Importa skill", "Import skills"),
    hint: tr("Copia le skill di altri assistenti in Talos; gli originali restano dove sono",
      "Copy skills from other assistants into Talos; the originals stay where they are"),
    filterable: true, searchPlaceholder: tr("Cerca una sorgente", "Search sources"),
    options: [...sources.map((item, index) => ({ key: item.root, group: item.app,
      label: `${item.app} · ${item.scope === "project" ? tr("progetto", "project") : tr("utente", "user")}`,
      detail: item.root, hint: tr("{count} skill", "{count} skills", { count: item.skills.length }), value: index })),
    { key: "path", label: tr("Apri un file o una cartella…", "Open a file or folder…"),
      detail: tr("SKILL.md · cartella di una skill · cartella con più skill", "SKILL.md · a skill folder · a folder of skills"),
      value: -1, alwaysVisible: true, tone: "action" as const }] });
  if (!source || opts.signal.aborted) return null;
  let candidates: readonly Skill[];
  if (source.value >= 0) candidates = sources[source.value]!.skills;
  else {
    const raw = (await opts.ctl.promptInput(tr("Percorso di SKILL.md o della cartella (Esc annulla)", "Path to SKILL.md or the folder (Esc cancels)"),
      { signal: opts.signal, placeholder: "~/.claude/skills/my-skill" }))?.trim();
    if (!raw || opts.signal.aborted) return null;
    const path = normalizeImportPath(raw, opts.env, opts.cwd);
    candidates = skillsAtPath(path);
    if (!candidates.length) {
      await notify([tr("Nessuna skill valida in {path}.", "No valid skill in {path}.", { path }),
        tr("Serve un SKILL.md con frontmatter name/description e istruzioni.", "A SKILL.md with name/description frontmatter and instructions is required.")]);
      return null;
    }
  }
  const present = new Set(opts.installed.map(skill => skill.name));
  const choice = await selectOption({ ...common, title: tr("Scegli le skill da importare", "Choose skills to import"),
    filterable: true, searchPlaceholder: tr("Cerca una skill", "Search skills"),
    options: [{ key: "*", label: tr("Importa tutte ({count})", "Import all ({count})", { count: candidates.length }),
      detail: tr("Le skill con un nome già presente vengono conservate", "Skills whose name already exists are preserved"),
      value: "*", alwaysVisible: true, tone: "action" as const },
    ...candidates.map(skill => ({ key: skill.name, label: skill.name, detail: skill.description,
      ...(present.has(skill.name) ? { hint: tr("già in Talos", "already in Talos") } : {}), value: skill.name }))] });
  if (!choice || opts.signal.aborted) return null;
  const chosen = choice.value === "*" ? candidates : candidates.filter(skill => skill.name === choice.value);
  const fallback = defaultSkillScope(opts.cwd);
  const scope = await selectOption({ ...common, title: tr("Dove importarle", "Where to import them"), initialKey: fallback,
    options: [
      { key: "project", label: tr("Questo progetto", "This project"), detail: ".talos/skills", value: "project" as SkillScope },
      { key: "user", label: tr("Tutti i progetti", "All projects"), detail: "~/.talos/skills", value: "user" as SkillScope },
    ] });
  if (!scope || opts.signal.aborted) return null;
  const result = importSkills(chosen, scope.value, opts.cwd, opts.env);
  await notify(skillImportSummary(result, scope.value));
  return result;
}
