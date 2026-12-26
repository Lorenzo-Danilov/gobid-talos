import { sleepLength } from "../core/sleep-context.js";
import { tr } from "./i18n.js";
import { wrapText } from "./terminal-text.js";

export function sleepNotice(ms: number, columns: number, style: (text: string) => string = text => text): string {
  const text = tr("Il PC è stato sospeso per {time} · riprendo da dove ero", "Your computer was asleep for {time} · picking up where I left off", { time: sleepLength(ms) });
  return "\n" + wrapText(text, Math.max(8, columns - 4), true).map(row => style("  " + row)).join("\n") + "\n";
}
