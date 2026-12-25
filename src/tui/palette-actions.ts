import type { SelectOption } from "./selector.js";
import { tr } from "./i18n.js";

export interface ShortcutKey { readonly text: string; readonly name: string; readonly ctrl?: boolean; readonly meta?: boolean; readonly shift?: boolean }
interface PaletteAction { readonly id: string; readonly keys: string; readonly key: ShortcutKey; readonly label: () => string }

export const PALETTE_LINE = "/commands ";
const PREFIX = "action:";
const ctrl = (name: string, text: string): ShortcutKey => ({ text, name, ctrl: true });
const alt = (name: string): ShortcutKey => ({ text: name, name, meta: true });

export const PALETTE_ACTIONS: readonly PaletteAction[] = [
  { id: "activity", keys: "Ctrl+G", key: ctrl("g", "\x07"), label: () => tr("Mostra la lista delle attività", "Show the task list") },
  { id: "changes", keys: "Ctrl+O", key: ctrl("o", "\x0f"), label: () => tr("Mostra le modifiche fatte in questa chat", "Show the changes made in this chat") },
  { id: "agents", keys: "Ctrl+R", key: ctrl("r", "\x12"), label: () => tr("Mostra gli agenti", "Show the agents") },
  { id: "processes", keys: "Alt+B", key: alt("b"), label: () => tr("Mostra i processi in background", "Show the background processes") },
  { id: "queue", keys: "Alt+Q", key: alt("q"), label: () => tr("Mostra la coda dei messaggi", "Show the message queue") },
  { id: "effort", keys: "Alt+E", key: alt("e"), label: () => tr("Cambia il livello di effort", "Change the effort level") },
  { id: "select", keys: "Alt+M", key: alt("m"), label: () => tr("Seleziona e copia testo con la tastiera", "Select and copy text with the keyboard") },
  { id: "dictate", keys: "Alt+D", key: alt("d"), label: () => tr("Detta il messaggio a voce", "Dictate the message") },
  { id: "permissions", keys: "Shift+Tab", key: { text: "\x1b[Z", name: "tab", shift: true }, label: () => tr("Cambia la modalità dei permessi", "Change the permission mode") },
  { id: "chat", keys: "Alt+N", key: alt("n"), label: () => tr("Apri una nuova chat accanto a questa", "Start a new chat beside this one") },
  { id: "split", keys: "Alt+L", key: alt("l"), label: () => tr("Mostra due chat affiancate o torna a una", "Show two chats side by side or go back to one") },
  { id: "swap", keys: "Alt+X", key: alt("x"), label: () => tr("Scambia le due chat affiancate", "Swap the two side-by-side chats") },
  { id: "latest", keys: "Ctrl+End", key: { text: "", name: "end", ctrl: true }, label: () => tr("Torna agli ultimi messaggi", "Go back to the latest messages") },
  { id: "redraw", keys: "Ctrl+L", key: ctrl("l", "\x0c"), label: () => tr("Ridisegna lo schermo", "Redraw the screen") },
];

export function paletteOptions(): readonly SelectOption<string>[] {
  return PALETTE_ACTIONS.map(action => ({ key: PREFIX + action.id, label: action.label(), detail: action.keys, group: tr("Azioni", "Actions"), value: PREFIX + action.id }));
}

export function paletteShortcut(value: string): ShortcutKey | undefined {
  return PALETTE_ACTIONS.find(action => PREFIX + action.id === value)?.key;
}
