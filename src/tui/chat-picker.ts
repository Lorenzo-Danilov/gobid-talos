import { withKeys } from "./key-bindings.js";
import { CHAT_NEW_HREF, chatResumeHref, relativeAge, type SidebarChats } from "./chat-sidebar.js";
import { ChoiceModalScreen, type ChoiceModalContent, type ModalSection } from "./choice-modal.js";
import type { MemoryPalette } from "./memory-palette.js";
import { oneLine } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { pinnedLabel } from "../core/session-order.js";

export const CHAT_PICKER_SAVED_VISIBLE = 10;

export function chatPickerContent(chats: Omit<SidebarChats, "view">, now = chats.now ?? Date.now()): ChoiceModalContent {
  const saved = chats.saved.slice(0, CHAT_PICKER_SAVED_VISIBLE);
  const sections: ModalSection[] = [{
    choices: [{ label: "+ " + tr("Nuova chat", "New chat"), detail: withKeys("Alt+N"), command: CHAT_NEW_HREF, current: false }],
  }];
  if (saved.length) sections.push({
    heading: tr("Riprendi una sessione di questa cartella", "Resume a session from this folder"),
    choices: saved.map(chat => ({ label: pinnedLabel(oneLine(chat.title) || tr("Senza titolo", "Untitled"), chat.pinned), detail: relativeAge(chat.updatedAt, now), command: chatResumeHref(chat.id), current: false })),
  });
  return {
    title: tr("Apri una chat", "Open a chat"),
    status: tr("Chat aperte: {count}", "Open chats: {count}", { count: chats.open.length }),
    intro: saved.length
      ? tr("Crea una chat nuova o riprendi una sessione salvata: si apre come scheda in alto.", "Create a new chat or resume a saved session: it opens as a tab on top.")
      : tr("Nessuna sessione salvata da riprendere in questa cartella.", "No saved session to resume in this folder."),
    sections,
    hint: tr("↑↓ scegli · Invio apri · Esc chiudi", "↑↓ choose · Enter open · Esc close"),
    closeLabel: tr("Esc Chiudi", "Esc Close"),
  };
}

export interface ChatPickerOptions {
  readonly chats: () => Omit<SidebarChats, "view">;
  readonly run: (href: string) => void;
  readonly close: () => void;
  readonly backdrop?: readonly string[];
  readonly palette?: () => MemoryPalette;
}

export function createChatPicker(o: ChatPickerOptions): ChoiceModalScreen {
  return new ChoiceModalScreen({ content: () => chatPickerContent(o.chats()), run: o.run, close: o.close,
    ...(o.backdrop ? { backdrop: o.backdrop } : {}), ...(o.palette ? { palette: o.palette } : {}) });
}
