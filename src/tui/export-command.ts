import { errorText } from "../core/values.js";
import { parseChatExportRequest, saveChatExport, type ExportableChat } from "./chat-export.js";
import { getLanguage, tr } from "./i18n.js";

export interface ExportOutcome { readonly text: string; readonly failed: boolean }

export function runExportCommand(args: string, chat: ExportableChat, cwd: string): ExportOutcome {
  if (!chat.nodeChain().length) return { text: tr("La chat è vuota: non c'è nulla da esportare.", "The chat is empty: there is nothing to export."), failed: true };
  const labels = {
    user: tr("Tu", "You"), assistant: "Talos", tool: tr("Operazione", "Operation"), result: tr("Risultato", "Result"), failed: tr("Non riuscita", "Failed"),
    images: (count: number) => tr("Immagini allegate: {count}", "Attached images: {count}", { count }),
  };
  try {
    const path = saveChatExport(chat, parseChatExportRequest(args), cwd, labels, new Date(), getLanguage());
    return { text: tr("Chat esportata in {path}. Controlla il contenuto prima di condividerla.", "Chat exported to {path}. Check its content before sharing it.", { path }), failed: false };
  } catch (error) {
    const exists = (error as NodeJS.ErrnoException).code === "EEXIST";
    return { text: exists ? tr("Il file esiste già: scegli un altro nome.", "The file already exists: choose another name.")
      : tr("Esportazione non riuscita: {error}", "Export failed: {error}", { error: errorText(error) }), failed: true };
  }
}
