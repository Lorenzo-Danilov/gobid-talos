import { fitLine, oneLine, plainText, terminalWidth } from "./terminal-text.js";

export function disclosureRow(label: string, width: number, expanded: boolean,
  accent: (text: string) => string = text => text, indent = 1, labelStyle: (text: string) => string = text => text): string {
  const title = oneLine(plainText(label)).replace(/^\s*[▸▾•◇◆●✓×]\s*/, "")
    .replace(/\s*·\s*(?:clicca per (?:aprire|chiudere)|click to (?:expand|collapse))\s*$/, "");
  const prefix = " ".repeat(indent) + (indent && !title.startsWith("⤷") ? "• " : "");
  return fitLine(prefix + labelStyle(fitLine(title, Math.max(0, width - terminalWidth(prefix)))), width);
}
