import { tr } from "./i18n.js";
import { wrapText } from "./terminal-text.js";
export function interruptionNotice(columns: number, style: (text: string) => string = text => text): string {
  const message = tr("Conversazione interrotta — usa /feedback se qualcosa non ha funzionato", "Conversation interrupted — use /feedback if something went wrong");
  return "\n" + wrapText(message, Math.max(1, columns - 5), true).map((row, i) => style((i ? "    " : "  ■ ") + row)).join("\n") + "\n";
}
