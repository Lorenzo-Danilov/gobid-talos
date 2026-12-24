import { selectOption, type SelectOption } from "./selector.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";

export function collabMenuOptions(editable = true): readonly SelectOption<string>[] {
  const rows: SelectOption<string>[] = [
    { key: "new", value: "new", label: tr("Nuova collaborazione", "New collaboration"), detail: tr("Affida un obiettivo o più attività ad altri agenti", "Hand a goal or several tasks to other agents") },
    { key: "chats", value: "chats", label: tr("Chat dei collaboratori", "Helper chats"), detail: tr("Apri le conversazioni per leggere e inviare messaggi", "Open conversations to read and send messages") },
    { key: "help", value: "help", label: tr("Sintassi ed esempi", "Syntax and examples"), detail: tr("Obiettivo singolo, gruppi e lavoro in parallelo", "Single goal, groups and parallel work") },
  ];
  return editable ? rows : rows.filter(row => row.value !== "new");
}

export function collabHelpOptions(): readonly SelectOption<string>[] {
  return [
    { value: "goal", label: tr("Un obiettivo", "One goal"), detail: "/collab " + tr("Crea una pagina profilo con autenticazione", "Build a profile page with authentication"),
      hint: tr("Talos suddivide automaticamente un obiettivo in gruppi di lavoro.", "Talos automatically splits a goal into work groups.") },
    { value: "groups", label: tr("Più attività", "Multiple tasks"), detail: "/collab auth: login OAuth; ui: pagina profilo; api: endpoint REST",
      hint: tr("Separa le attività con ;. Ogni gruppo accetta slug: obiettivo oppure solo l’obiettivo.", "Separate tasks with ;. Each group accepts slug: goal or just a goal.") },
    { value: "parallel", label: tr("Esecuzione", "Execution"), detail: tr("Gruppi in parallelo o in sequenza", "Groups in parallel or sequentially"),
      hint: tr("Quando ci sono più gruppi puoi scegliere l’esecuzione parallela. I collaboratori condividono la memoria del lavoro.", "With multiple groups you can choose parallel execution. Collaborators share work memory.") },
  ];
}

export async function showCollabMenu(opts: { ctl: InputControl; theme: TuiTheme; signal: AbortSignal; terminalColumns(): number }): Promise<string | null> {
  const common = { ...opts, mouse: true, wide: true, commandList: true, fullHeight: true,
    striped: true, coloredRows: true, accentRows: true, filterable: true, labelRatio: .3 };
  while (!opts.signal.aborted) {
    const selected = await selectOption({ ...common, title: "/collab",
      searchPlaceholder: tr("Cerca un’azione", "Search actions"), options: collabMenuOptions(!opts.ctl.busyCommands) });
    if (!selected) return null;
    if (selected.value === "chats") { opts.ctl.showAgents?.(); return null; }
    if (selected.value === "new") {
      const goal = await opts.ctl.promptInput(tr("Obiettivo o attività separate da ;", "Goal or tasks separated by ;"),
        { panelTitle: tr("/collab · Nuova collaborazione", "/collab · New collaboration"), maxLength: 8000, signal: opts.signal });
      if (goal?.trim()) return goal.trim();
      continue;
    }
    while (!opts.signal.aborted) {
      const entry = await selectOption({ ...common, title: tr("/collab · Sintassi ed esempi", "/collab · Syntax and examples"), options: collabHelpOptions() });
      if (!entry) break;
      await selectOption({ ...common, title: entry.label, messageView: true, initialDetails: true,
        options: [{ ...entry, detail: `${entry.detail}\n\n${entry.hint}` }] });
    }
  }
  return null;
}
