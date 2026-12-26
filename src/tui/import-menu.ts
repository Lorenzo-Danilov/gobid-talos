import { errorText } from "../core/values.js";
import { ConversationCatalog, IMPORT_BATCH_SIZE, type ConversationCursor } from "../core/conversation-catalog.js";
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";
import { IMPORT_SOURCES, readConversationFile, saveImportedConversation, type ImportSource } from "../core/conversation-import.js";
import { conversationRoots, readCandidate, type ConversationCandidate } from "../core/conversation-sources.js";
import type { Session } from "../core/session.js";
import { savedTalosChat } from "../core/talos-chat-import.js";
import { normalizeImportPath } from "./import-path.js";

export async function importMenu(args: string, options: { ctl: InputControl; theme: TuiTheme;
  terminalColumns: () => number; signal?: AbortSignal; env: NodeJS.ProcessEnv; cwd: string; sessionDir: string }): Promise<Session | undefined> {
  const { ctl, theme, terminalColumns } = options;
  const match = /^(\S+)(?:\s+([\s\S]+))?$/.exec(args.trim());
  let source = match?.[1]?.toLowerCase();
  if (source === "claude-code") source = "claude";
  let path = match?.[2]?.trim();
  if (source && !Object.hasOwn(IMPORT_SOURCES, source) && savedTalosChat(normalizeImportPath(args, options.env, options.cwd))) { source = "talos"; path = args.trim(); }
  if (source && !Object.hasOwn(IMPORT_SOURCES, source)) {
    ctl.write(theme.yellow("\n/import [codex|antigravity|cursor|claude|talos] [file.jsonl|file.json|file.md]\n")); return;
  }
  if (!source) {
    const selected = await selectOption({ title: tr("Importa una conversazione", "Import a conversation"),
      commandList: true, striped: true, wide: true, fullHeight: true, filterable: true,
      searchPlaceholder: tr("Cerca un assistente", "Search assistants"),
      hint: tr("Seleziona la provenienza · crea una copia in Talos", "Choose the source · creates a copy in Talos"),
      options: Object.entries(IMPORT_SOURCES).map(([value, label]) => ({ value, label,
        detail: value === "antigravity" ? tr("File JSON o Markdown esportati", "Exported JSON or Markdown files")
          : value === "talos" ? tr("Chat salvata con /export json", "Chat saved with /export json")
          : value === "cursor" ? tr("Chat locali o export JSON/Markdown", "Local chats or JSON/Markdown exports")
          : tr("Conversazioni locali o file esportato", "Local conversations or exported file") })),
      signal: options.signal, ctl, theme, terminalColumns });
    if (!selected) return;
    source = selected.value;
  }
  const provider = source as ImportSource;
  let candidate: ConversationCandidate | undefined;
  if (!path && provider === "talos") {
    path = (await ctl.promptInput(tr("Percorso del file JSON salvato con /export (Esc annulla)", "Path of the JSON file saved with /export (Esc cancels)")))?.trim();
    if (!path) return;
  }
  if (!path) {
    ctl.setStatus(tr("Cerco gli archivi delle conversazioni…", "Finding conversation archives…"));
    let catalog: ConversationCatalog;
    try { catalog = await ConversationCatalog.create(provider, conversationRoots(provider, options.env), { signal: options.signal }); }
    catch (error) { if (options.signal?.aborted) return; throw error; }
    finally { ctl.setStatus(null); }
    type Choice = { kind: "file" } | { kind: "session"; candidate: ConversationCandidate } | { kind: "more" } | { kind: "previous" };
    let cursor: ConversationCursor = { file: 0, item: 0 };
    const previous: ConversationCursor[] = [];
    let query = "";
    while (!candidate && !path) {
      ctl.setStatus(tr("Carico fino a 50 titoli…", "Loading up to 50 titles…"));
      let page: Awaited<ReturnType<ConversationCatalog["page"]>>;
      try { page = await catalog.page(cursor, IMPORT_BATCH_SIZE, { signal: options.signal }); }
      catch (error) { if (options.signal?.aborted) return; throw error; }
      finally { ctl.setStatus(null); }
      const choices: import("./selector.js").SelectOption<Choice>[] = [
        { key: "file", value: { kind: "file" }, label: tr("Apri un file esportato…", "Open an exported file…"), detail: "JSON / JSONL / Markdown", alwaysVisible: true },
        ...page.conversations.map((value, index) => ({ key: `session:${index}`, value: { kind: "session" as const, candidate: value },
          label: value.title, detail: new Date(value.updatedAt).toLocaleDateString(), group: value.path })),
        ...(previous.length ? [{ key: "previous", value: { kind: "previous" as const }, label: tr("‹ 50 precedenti", "‹ Previous 50"), detail: "", alwaysVisible: true }] : []),
        ...(page.next ? [{ key: "more", value: { kind: "more" as const }, label: tr("Mostra altro · prossime 50 ›", "Show more · next 50 ›"), detail: tr("Carica il batch successivo", "Load the next batch"), alwaysVisible: true }] : []),
      ];
      const selected = await selectOption({ title: `${tr("Importa", "Import")} / ${IMPORT_SOURCES[provider]}`,
        hint: tr("Batch {batch} · fino a 50 sessioni · ricerca nel batch · Tab percorso", "Batch {batch} · up to 50 sessions · search this batch · Tab file path", { batch: previous.length + 1 }),
        commandList: true, searchPlaceholder: tr("Cerca in queste 50 conversazioni", "Search these 50 conversations"),
        filterable: true, fullHeight: true, wide: true, striped: true, labelRatio: .75,
        currentKey: page.conversations.length ? "session:0" : "file", initialQuery: query, onQueryChange: value => { query = value; },
        options: choices, signal: options.signal, ctl, theme, terminalColumns });
      if (!selected) return;
      const choice = selected.value;
      if (choice.kind === "more" && page.next) { previous.push(cursor); cursor = page.next; continue; }
      if (choice.kind === "previous") { cursor = previous.pop() ?? { file: 0, item: 0 }; continue; }
      if (choice.kind === "session") { candidate = choice.candidate; break; }
      if (catalog.binary) ctl.write(theme.dim(tr("\nTrovati archivi binari Antigravity: esporta la chat come JSON o Markdown.\n", "\nBinary Antigravity archives found: export the chat as JSON or Markdown.\n")));
      path = (await ctl.promptInput(tr("Percorso del transcript o export (Esc annulla)", "Transcript or export file path (Esc cancels)")))?.trim();
      if (!path) return;
    }
  }
  try {
    let file = (path ?? "").replace(/^(["'])([\s\S]*)\1$/, "$2");
    if (file.startsWith("~/")) file = join(options.env["HOME"] || homedir(), file.slice(2));
    if (process.platform !== "win32" && /^[a-z]:[\\/]/i.test(file)) file = `/mnt/${file[0]!.toLowerCase()}/${file.slice(3).replace(/\\/g, "/")}`;
    options.signal?.throwIfAborted();
    ctl.setStatus(tr("Importo la conversazione selezionata…", "Importing the selected conversation…"));
    await new Promise<void>(resolve => setImmediate(resolve));
    const conversation = candidate ? { ...readCandidate(candidate), title: candidate.title } : readConversationFile(resolve(options.cwd, file), provider);
    const imported = saveImportedConversation(options.sessionDir, provider, conversation);
    if (conversation.omitted) ctl.write(theme.dim(tr("\nImportati solo messaggi testuali; elementi non testuali o secondari esclusi.\n", "\nImported text messages only; non-text or sidechain items excluded.\n")));
    return imported;
  } catch (error) {
    if (options.signal?.aborted) return;
    ctl.write(theme.yellow(`\n${tr("Importazione non riuscita", "Import failed")}: ${errorText(error)}\n`));
    return;
  } finally { ctl.setStatus(null); }
}
