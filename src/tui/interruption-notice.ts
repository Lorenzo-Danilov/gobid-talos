import { tr } from "./i18n.js";
import { hyperlink, wrapText } from "./terminal-text.js";

export function interruptionNotice(columns: number, style: (text: string) => string = text => text): string {
  const message = tr("Interrotto · scrivi come proseguire. Qualcosa non ha funzionato? /feedback", "Stopped · type how to go on. Something went wrong? /feedback");
  const prompt = tr("Continua da dove eri rimasto", "Continue from where you left off");
  const resume = "    " + hyperlink("talos-next:" + encodeURIComponent(prompt), "[ " + tr("Continua", "Continue") + " ]");
  return "\n" + wrapText(message, Math.max(1, columns - 5), true).map((row, i) => style((i ? "    " : "  ■ ") + row)).join("\n") + "\n" + resume + "\n";
}
