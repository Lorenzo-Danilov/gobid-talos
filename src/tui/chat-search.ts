import type { ScrollbackLine } from "./native-scrollback.js";
import type { InputControl } from "./repl.js";
import { tr } from "./i18n.js";
import { showMessage, type MenuFrame } from "./menu-dialogs.js";
import { selectOption } from "./selector.js";
import { plainText } from "./terminal-text.js";

const MAX_MATCHES = 300;
const MARKS = /\p{M}/gu;
const comparable = (text: string): string => text.normalize("NFD").replace(MARKS, "").toLowerCase();

export interface ChatMatch { readonly id: number; readonly text: string; readonly recent: number }

export function searchChat(lines: readonly ScrollbackLine[], query: string): readonly ChatMatch[] {
  const wanted = comparable(query.trim());
  if (!wanted) return [];
  const matches: ChatMatch[] = [];
  for (let index = lines.length - 1; index >= 0 && matches.length < MAX_MATCHES; index--) {
    const text = plainText(lines[index]!.text).trim();
    if (comparable(text).includes(wanted)) matches.push({ id: lines[index]!.id, text, recent: lines.length - index });
  }
  return matches;
}

export async function showChatSearch(ctl: InputControl, frame: MenuFrame, initial = ""): Promise<void> {
  const title = tr("Cerca nella chat", "Search the chat");
  if (!ctl.searchableLines || !ctl.showLineInChat) return;
  const query = initial.trim() || (await ctl.promptInput(tr("Testo da cercare", "Text to find"), { panelTitle: title, placeholder: tr("Una parola o una frase", "A word or a sentence"), signal: frame.signal }))?.trim();
  if (!query) return;
  const matches = searchChat(ctl.searchableLines(), query);
  if (!matches.length) return showMessage(frame, title, tr("Nessun risultato per \u201c{query}\u201d.", "No results for \u201c{query}\u201d.", { query }));
  const chosen = await selectOption<unknown>({ ...frame, title: `${title} · ${query}`, commandList: true, wide: true, fullHeight: true, striped: true, filterable: true,
    hint: tr("{count} risultati, dal più recente · Invio va a quel punto · Esc torna in fondo", "{count} results, newest first · Enter goes there · Esc returns to the bottom", { count: matches.length }),
    searchPlaceholder: tr("Restringi i risultati", "Narrow the results"),
    options: matches.map(match => ({ key: String(match.id), label: match.text, detail: "", value: match.id })) });
  if (typeof chosen?.value === "number" && !ctl.showLineInChat(chosen.value))
    await showMessage(frame, title, tr("Quel punto non è più raggiungibile da qui: usa la ricerca del terminale.", "That point can no longer be reached from here: use your terminal's search."));
}
