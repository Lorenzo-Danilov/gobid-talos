import { mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { homeDirFromEnv } from "../core/env-paths.js";
import { listMemories, readMemoryIndex, type SaveMemoryInput } from "../core/project-memory.js";
import { importPreparedMemories, memoryImportPage, memoryImportSources, prepareMemoryImport, type MemoryImportSource } from "../core/memory-import.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { openLinkButton } from "./link-button.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";

interface MemoryMenuOptions { dir: string; cwd: string; env: NodeJS.ProcessEnv; ctl: InputControl; theme: TuiTheme;
  terminalColumns: () => number; signal: AbortSignal }
const memoryName = (name: string) => name.replace(/^(?:claude|codex|file)-(.+)-[a-f0-9]{12}$/, "$1").replace(/-/g, " ");

export async function showMemoryMenu(opts: MemoryMenuOptions): Promise<void> {
  const { ctl, theme, terminalColumns, signal } = opts;
  const common = { ctl, theme, terminalColumns, signal, commandList: true, striped: true, coloredRows: true, wide: true, fullHeight: true };
  const show = async (title: string, detail: string) => { await selectOption({ ...common, title, messageView: true, initialDetails: true,
    options: [{ label: "", detail, value: "close" }] }); };
  if (!opts.dir) { await show(tr("Memoria del progetto", "Project memory"), tr("Memoria disattivata (TALOS_AUTO_MEMORY=0).", "Memory is disabled (TALOS_AUTO_MEMORY=0).")); return; }

  const importMenu = async () => {
    const sources = memoryImportSources(opts.env, opts.cwd);
    const sourceChoice = await selectOption({ ...common, title: tr("Importa memorie", "Import memories"), filterable: true,
      searchPlaceholder: tr("Cerca una sorgente", "Search sources"), options: [
        ...sources.map(source => ({ label: source.label, detail: source.path, value: source as MemoryImportSource | undefined })),
        { label: tr("Apri file o cartella…", "Open file or folder…"), detail: "Claude Code · Codex · Markdown", value: undefined, alwaysVisible: true },
      ] });
    if (!sourceChoice || signal.aborted) return;
    let source = sourceChoice.value;
    if (!source) {
      let path = (await ctl.promptInput(tr("Percorso di una memoria .md o cartella", "Memory .md file or folder path"), {
        panelTitle: tr("Importa memorie", "Import memories"),
      }))?.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
      if (!path || signal.aborted) return;
      if (path.startsWith("~/")) path = join(homeDirFromEnv(opts.env), path.slice(2));
      if (process.platform !== "win32" && /^[a-z]:[\\/]/i.test(path)) path = `/mnt/${path[0]!.toLowerCase()}/${path.slice(3).replace(/\\/g, "/")}`;
      source = { label: basename(path), path: resolve(opts.cwd, path), provider: "file" };
    }
    let offset = 0;
    while (!signal.aborted) {
      let page: ReturnType<typeof memoryImportPage>;
      try { page = memoryImportPage(source, offset); }
      catch (error) { await show(tr("Importazione memorie", "Memory import"), (error as Error).message); return; }
      const choice = await selectOption({ ...common, title: source.label, filterable: true,
        searchPlaceholder: tr("Cerca in queste 50 memorie", "Search these 50 memories"),
        hint: tr("Anteprima prima dell'importazione · fino a 50 file per pagina", "Preview before importing · up to 50 files per page"),
        options: [
          ...(page.files.length ? [{ label: tr("Importa questa pagina", "Import this page"), detail: `${page.files.length} file`, value: "all", alwaysVisible: true }] : []),
          ...page.files.map(file => ({ label: basename(file), detail: source!.provider, value: file })),
          ...(page.next !== undefined ? [{ label: tr("Mostra altre 50 ›", "Show next 50 ›"), detail: "", value: "next", alwaysVisible: true }] : []),
          ...(offset ? [{ label: tr("‹ 50 precedenti", "‹ Previous 50"), detail: "", value: "previous", alwaysVisible: true }] : []),
        ] });
      if (!choice) return;
      if (choice.value === "next") { offset = page.next!; continue; }
      if (choice.value === "previous") { offset = Math.max(0, offset - 50); continue; }
      const files = choice.value === "all" ? page.files : [choice.value];
      const entries: SaveMemoryInput[] = [];
      const failed: string[] = [];
      let total = 0;
      for (const file of files) {
        try {
          const parts = prepareMemoryImport(file, source.provider);
          const size = parts.reduce((n, entry) => n + entry.body.length, 0);
          if (total + size > 2_000_000) { failed.push(basename(file)); continue; }
          entries.push(...parts); total += size;
        } catch { failed.push(basename(file)); }
      }
      if (!entries.length) { await show(tr("Importazione memorie", "Memory import"), tr("Nessuna memoria leggibile e non vuota.", "No readable, nonempty memories.")); continue; }
      await show(tr("Anteprima importazione", "Import preview"), choice.value === "all"
        ? entries.map(entry => `${entry.title} · ${entry.type}\n${entry.description}`).join("\n\n")
        : entries.map(entry => `${entry.title} · ${entry.type}\n${entry.description}\n\n${entry.body}`).join("\n\n"));
      if (signal.aborted) return;
      const confirm = await selectOption({ ...common, title: tr("Importa {count} memorie in Talos", "Import {count} memories into Talos", { count: entries.length }),
        hint: tr("La sorgente resta intatta; le memorie già presenti vengono conservate.", "The source stays unchanged; existing memories are preserved."),
        filterable: true, searchPlaceholder: tr("Scegli un'azione", "Choose an action"), options: [
          { label: tr("Importa nel progetto corrente", "Import into the current project"), detail: opts.dir, value: true },
          { label: tr("Annulla", "Cancel"), detail: "", value: false },
        ] });
      if (!confirm?.value) continue;
      const result = importPreparedMemories(opts.dir, entries);
      await show(tr("Importazione completata", "Import complete"), tr("Importate: {imported}\nGià presenti: {skipped}\nNon importate: {errors}",
        "Imported: {imported}\nAlready present: {skipped}\nNot imported: {errors}", { ...result, errors: result.errors + failed.length }));
      return;
    }
  };

  while (!signal.aborted) {
    const memories = listMemories(opts.dir);
    const choice = await selectOption({ ...common, title: tr("Memoria del progetto · {count}", "Project memory · {count}", { count: memories.length }),
      filterable: true, searchPlaceholder: tr("Cerca nome, tipo o descrizione", "Search name, type or description"),
      hint: opts.dir,
      options: [
        { label: tr("[ Importa memorie ]", "[ Import memories ]"), detail: "Claude Code · Codex · file / cartella", value: "import", alwaysVisible: true },
        { label: "MEMORY.md", detail: tr("Elenco delle memorie che Talos legge a ogni avvio", "List of the memories Talos reads at every start"), value: "index" },
        ...memories.map(entry => ({ label: memoryName(entry.name), detail: `${entry.type || "reference"} · ${entry.description || entry.file}`, group: entry.file, value: entry.file })),
        { label: tr("Apri cartella", "Open folder"), detail: opts.dir, value: "folder", alwaysVisible: true },
      ] });
    if (!choice) return;
    if (choice.value === "import") { await importMenu(); continue; }
    if (choice.value === "index") { await show("MEMORY.md", readMemoryIndex(opts.dir) || tr("Indice ancora vuoto. Puoi importare memorie o salvarle durante la chat.", "The index is empty. Import memories or save them during a chat.")); continue; }
    if (choice.value === "folder") { mkdirSync(opts.dir, { recursive: true }); if (!await openLinkButton(pathToFileURL(opts.dir).href)) await show(tr("Memoria del progetto", "Project memory"), opts.dir); continue; }
    const memory = memories.find(entry => entry.file === choice.value);
    if (memory) await show(memoryName(memory.name), `${memory.type || "reference"} · ${memory.description}\n${memory.source || memory.file}\n\n${memory.body}`);
  }
}
