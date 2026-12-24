import { resolve } from "node:path";
import type { Harness } from "../core/bootstrap.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";

export async function showWorkspaceMenu(harness: Harness, opts: { ctl: InputControl; theme: TuiTheme; terminalColumns(): number; signal: AbortSignal;
  switchWorkspace?(path: string): Promise<void> }, action = "", args = ""): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  const confirm = async (_action: string, detail: string) => (await selectOption({ ...common, title: "/workspace", hint: detail, options: [
    { key: "no", label: tr("Annulla", "Cancel"), detail: tr("Mantieni il workspace attuale", "Keep the current workspace"), value: false }, { key: "yes", label: tr("Conferma", "Confirm"), detail, value: true },
  ] }))?.value === true;
  if (!action) {
    const choice = await selectOption({ ...common, title: "/workspace", hint: harness.config.cwd, options: [
      { label: tr("Apri progetto", "Open project"), detail: tr("Passa a un altro progetto e apri una nuova chat", "Switch to another project and open a new chat"), value: "switch" },
      { label: tr("Aggiungi cartella", "Add folder"), detail: tr("Talos potrà leggere e modificare anche quella cartella", "Talos will also be able to read and edit that folder"), value: "add" },
      ...harness.fsRoots.map(path => ({ label: path, detail: tr("Rimuovi dal workspace", "Remove from workspace"), value: "remove:" + path })),
    ] });
    if (!choice) return;
    if (choice.value.startsWith("remove:")) { action = "remove"; args = choice.value.slice(7); }
    else action = choice.value;
  }
  const path = args || await opts.ctl.promptInput(tr("Directory", "Directory"), { panelTitle: "/workspace", placeholder: tr("Percorso del progetto o della directory", "Project or directory path"), signal: opts.signal });
  if (!path) return;
  if (action === "switch") {
    if (!opts.switchWorkspace) throw new Error(tr("Il progetto si cambia dal terminale interattivo", "The project can be changed in the interactive terminal"));
    await opts.switchWorkspace(path); return;
  }
  const paths = action === "remove" ? harness.fsRoots.filter(root => root !== resolve(harness.config.cwd, path)) : [...harness.fsRoots, path];
  await harness.updateWorkspaceRoots(paths, confirm, opts.signal, "slash_command");
}
