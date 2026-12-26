import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { forgetWorkspaceFolder, rememberWorkspaceFolder, savedWorkspaceFolders } from "../core/saved-workspace-folders.js";
import { folderReferences, MAX_REFERENCE_DESCRIPTION, saveFolderReference } from "../core/folder-references.js";
import type { Harness } from "../core/bootstrap.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";
import { notifyStatus } from "./command-feedback.js";

const SAVE_FLAG = /(?:^|\s)--save(?=\s|$)/;

function realFolder(path: string): string {
  try { return realpathSync.native(path); } catch { return path; }
}

export async function showWorkspaceMenu(harness: Harness, opts: { ctl: InputControl; theme: TuiTheme; terminalColumns(): number; signal: AbortSignal;
  switchWorkspace?(path: string): Promise<void> }, action = "", args = ""): Promise<void> {
  const common = { ...opts, commandList: true, fullHeight: true, wide: true, striped: true, accentRows: true };
  const confirm = async (_action: string, detail: string) => (await selectOption({ ...common, title: "/workspace", hint: detail, options: [
    { key: "no", label: tr("Annulla", "Cancel"), detail: tr("Mantieni il workspace attuale", "Keep the current workspace"), value: false }, { key: "yes", label: tr("Conferma", "Confirm"), detail, value: true },
  ] }))?.value === true;
  const { cwd } = harness.config;
  const remember = (folder: string): void => {
    rememberWorkspaceFolder(cwd, folder, harness.env);
    notifyStatus(opts.ctl, tr("Cartella ricordata per questo progetto: {path}", "Folder remembered for this project: {path}", { path: folder }));
  };
  const describe = async (folder: string): Promise<void> => {
    const current = folderReferences(cwd, harness.env, [folder])[0];
    const ask = (question: string, placeholder: string, initialValue: string, maxLength: number): Promise<string | null> =>
      opts.ctl.promptInput(question, { panelTitle: "/workspace", placeholder, initialValue, maxLength, signal: opts.signal });
    const name = await ask(tr("Come chiami questa cartella? Lascia vuoto per togliere il nome", "What do you call this folder? Leave empty to remove the name"), tr("Per esempio: documentazione", "For example: documentation"), current?.name ?? "", 40);
    if (name === null) return;
    if (!name.trim()) { saveFolderReference(cwd, harness.env, folder, undefined); notifyStatus(opts.ctl, tr("Nome tolto", "Name removed")); return; }
    const description = await ask(tr("A cosa serve? Talos lo legge per sapere quando guardarci", "What is it for? Talos reads this to know when to look there"), tr("Per esempio: le regole di stile del sito", "For example: the style rules of the website"), current?.description ?? "", MAX_REFERENCE_DESCRIPTION);
    if (description === null) return;
    saveFolderReference(cwd, harness.env, folder, { name, description });
    if (!savedWorkspaceFolders(cwd, harness.env).includes(folder)) rememberWorkspaceFolder(cwd, folder, harness.env);
    notifyStatus(opts.ctl, tr("Talos ora conosce questa cartella come {name}", "Talos now knows this folder as {name}", { name: name.trim() }));
  };
  if (!action) {
    const saved = savedWorkspaceFolders(cwd, harness.env), missing = saved.filter(path => !harness.fsRoots.includes(path));
    const named = new Map(folderReferences(cwd, harness.env, harness.fsRoots).map(item => [item.path, [item.name, item.description].filter(Boolean).join(": ")]));
    const choice = await selectOption({ ...common, title: "/workspace", hint: harness.config.cwd, options: [
      { label: tr("Apri progetto", "Open project"), detail: tr("Passa a un altro progetto e apri una nuova chat", "Switch to another project and open a new chat"), value: "switch" },
      { label: tr("Aggiungi cartella", "Add folder"), detail: tr("Talos potrà leggere e modificare anche quella cartella", "Talos will also be able to read and edit that folder"), value: "add" },
      ...harness.fsRoots.map(path => ({ label: path, detail: named.get(path) ?? (saved.includes(path) ? tr("Ricordata per questo progetto", "Remembered for this project") : tr("Solo per questa chat", "Only for this chat")), value: "folder:" + path })),
      ...missing.map(path => ({ label: path, detail: tr("Ricordata, ma non aperta in questa chat. Scegli per dimenticarla", "Remembered, but not open in this chat. Choose it to forget it"), value: "remove:" + path })),
    ] });
    if (!choice) return;
    if (choice.value.startsWith("folder:")) {
      const folder = choice.value.slice(7), next = await selectOption({ ...common, title: "/workspace", hint: folder, options: [
        ...(saved.includes(folder) ? [] : [{ label: tr("Ricorda per questo progetto", "Remember for this project"), detail: tr("Talos la aprirà da solo anche nelle prossime chat", "Talos will open it on its own in future chats too"), value: "save" }]),
        { label: tr("Nome e descrizione", "Name and description"), detail: tr("Così Talos sa quando cercare lì", "So Talos knows when to look there"), value: "describe" },
        { label: tr("Rimuovi dal workspace", "Remove from workspace"), detail: tr("I file non vengono toccati", "The files are not touched"), value: "remove" },
      ] });
      if (!next) return;
      if (next.value === "save") { remember(folder); return; }
      if (next.value === "describe") { await describe(folder); return; }
      action = "remove"; args = folder;
    } else if (choice.value.startsWith("remove:")) { action = "remove"; args = choice.value.slice(7); }
    else action = choice.value;
  }
  const save = action === "add" && SAVE_FLAG.test(args);
  const path = (save ? args.replace(SAVE_FLAG, "").trim() : args) || await opts.ctl.promptInput(tr("Directory", "Directory"), { panelTitle: "/workspace", placeholder: tr("Percorso del progetto o della directory", "Project or directory path"), signal: opts.signal });
  if (!path) return;
  if (action === "switch") {
    if (!opts.switchWorkspace) throw new Error(tr("Il progetto si cambia dal terminale interattivo", "The project can be changed in the interactive terminal"));
    await opts.switchWorkspace(path); return;
  }
  const target = resolve(cwd, path), folder = realFolder(target);
  if (action === "remove") {
    const kept = harness.fsRoots.filter(root => root !== target && root !== folder), open = kept.length < harness.fsRoots.length;
    if (open) await harness.updateWorkspaceRoots(kept, confirm, opts.signal, "slash_command");
    if (!forgetWorkspaceFolder(cwd, path, harness.env) && !open) throw new Error(tr("Questa cartella non è fra quelle aggiunte: {path}", "This folder is not among the added ones: {path}", { path: target }));
    if (folderReferences(cwd, harness.env, [folder]).length) saveFolderReference(cwd, harness.env, folder, undefined);
    return;
  }
  let chosen: "chat" | "project" = save ? "project" : "chat";
  const confirmAdd = async (_action: string, detail: string): Promise<boolean> => {
    const choice = await selectOption({ ...common, title: "/workspace", hint: detail, options: [
      { key: "no", label: tr("Annulla", "Cancel"), detail: tr("Mantieni il workspace attuale", "Keep the current workspace"), value: "no" as const },
      { key: "yes", label: tr("Solo per questa chat", "Only for this chat"), detail: folder, value: "chat" as const },
      { key: "save", label: tr("Ricorda per questo progetto", "Remember for this project"), detail: tr("Talos la aprirà da solo anche nelle prossime chat", "Talos will open it on its own in future chats too"), value: "project" as const },
    ] });
    if (!choice || choice.value === "no") return false;
    chosen = choice.value;
    return true;
  };
  await harness.updateWorkspaceRoots([...harness.fsRoots, path], save ? confirm : confirmAdd, opts.signal, "slash_command");
  if (chosen === "project" && harness.fsRoots.includes(folder)) remember(folder);
}
