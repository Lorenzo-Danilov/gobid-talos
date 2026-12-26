import type { Skill } from "../skills/skills.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";
import { plainText } from "./terminal-text.js";
import { skillWeightText } from "./skill-usage.js";

const IMPORT_KEY = "\u0000import";

export async function showSkillsMenu(opts: { skills: readonly Skill[]; commandsEnabled: boolean; title: string;
  ctl: InputControl; theme: TuiTheme; terminalColumns(): number; signal: AbortSignal;
  uses?: ReadonlyMap<string, number>;
  onImport?: () => Promise<readonly Skill[] | null> }): Promise<string | null> {
  const common = { ctl: opts.ctl, theme: opts.theme, terminalColumns: opts.terminalColumns, signal: opts.signal,
    commandList: true, fullHeight: true, wide: true, striped: true, labelRatio: .3 };
  const listOf = (skills: readonly Skill[]) => [...skills].sort((a, b) => a.name.localeCompare(b.name)).map(skill => ({
    key: skill.name, label: skill.name, detail: `${skillWeightText(skill, opts.uses)} · ${skill.description}`, group: skill.path,
    hint: opts.commandsEnabled && skill.userInvocable !== false ? `/skill:${skill.name}` : tr("Comandi disabilitati", "Commands disabled"), value: skill as Skill | null,
  }));
  const importEntry = { key: IMPORT_KEY, label: tr("[ Importa skill ]", "[ Import skills ]"), detail: "Claude Code · Codex · Cursor · OpenCode · " + tr("file / cartella", "file / folder"),
    value: null as Skill | null, alwaysVisible: true, tone: "action" as const };
  let options = listOf(opts.skills);
  let lastKey: string | undefined, lastQuery = "";
  while (!opts.signal.aborted) {
    const selected = await selectOption({ ...common, title: opts.title, filterable: true,
      searchPlaceholder: tr("Cerca una skill", "Search skills"), options: opts.onImport ? [importEntry, ...options] : options,
      initialQuery: lastQuery, onQueryChange: query => { lastQuery = query; },
      ...(lastKey !== undefined ? { initialKey: lastKey } : {}) });
    if (!selected) return null;
    if (!selected.value) {
      lastKey = IMPORT_KEY;
      const reloaded = await opts.onImport?.();
      if (reloaded) options = listOf(reloaded);
      continue;
    }
    const skill = selected.value;
    lastKey = skill.name;
    while (!opts.signal.aborted) {
      const action = await selectOption({ ...common, title: skill.name, hint: `${skill.description} · ${skillWeightText(skill, opts.uses)}`, options: [
        ...(opts.commandsEnabled && skill.userInvocable !== false ? [{ label: tr("Usa skill", "Use skill"), detail: `/skill:${skill.name}`, value: "use" }] : []),
        { label: tr("Leggi istruzioni", "Read instructions"), detail: skill.path, value: "read" },
      ] });
      if (!action) break;
      if (action.value === "read") {
        await selectOption({ ...common, title: skill.name, messageView: true, initialDetails: true,
          options: [{ label: "", detail: plainText(`${skill.description}\n\n${skill.path}\n\n${skill.body}`), value: true }] });
        continue;
      }
      const args = await opts.ctl.promptInput(tr("Argomenti della skill (facoltativi)", "Skill arguments (optional)"), {
        panelTitle: skill.name, placeholder: skill.argumentHint || tr("Descrivi cosa vuoi fare, oppure premi Invio", "Describe what to do, or press Enter"),
        hint: skill.description, signal: opts.signal, maxLength: 16000,
      });
      if (args !== null && !opts.signal.aborted) return `/skill:${skill.name}${args.trim() ? ` ${args.trim()}` : ""}`;
    }
  }
  return null;
}
